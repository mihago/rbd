CREATE OR REPLACE FUNCTION logistics_ops.worker_point(actor BIGINT)
RETURNS BIGINT LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $function$
DECLARE
    local_id BIGINT;
BEGIN
    SELECT w.point_id INTO local_id
    FROM logistics.workers AS w JOIN logistics_ops.local_node AS n USING (point_id)
    WHERE w.worker_id = actor;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Работник должен быть закреплён за этим пунктом.' USING ERRCODE = '42501';
    END IF;
    RETURN local_id;
END
$function$;

CREATE OR REPLACE VIEW logistics_ops.incoming_trips AS
SELECT t.trip_number, t.arrive_at, t.recv_worker_id
FROM logistics.trips AS t
WHERE t.depart_at IS NOT NULL
  AND t.route_code IN (
      SELECT route_code FROM logistics.routes AS r
      JOIN logistics_ops.local_node AS n ON n.point_id = r.end_point_id
  )
WITH LOCAL CHECK OPTION;

CREATE OR REPLACE VIEW logistics_ops.destination_order_comments AS
SELECT o.order_id, o.comment
FROM logistics.orders AS o
WHERE EXISTS (
    SELECT FROM logistics.ordertrips AS ot
    JOIN logistics.trips AS t USING (trip_number)
    JOIN logistics.routes AS r USING (route_code)
    WHERE ot.order_id = o.order_id AND r.end_point_id = (SELECT point_id FROM logistics_ops.local_node)
      AND t.arrive_at IS NOT NULL
) AND EXISTS (
    SELECT FROM logistics.ordertrips AS ot
    JOIN logistics.trips AS t USING (trip_number)
    JOIN logistics.routes AS r USING (route_code)
    WHERE ot.order_id = o.order_id AND r.start_point_id = (SELECT point_id FROM logistics_ops.local_node)
      AND t.depart_at IS NULL
)
WITH LOCAL CHECK OPTION;

CREATE OR REPLACE FUNCTION logistics_ops.point_dashboard(actor BIGINT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    local_id BIGINT := logistics_ops.worker_point(actor);
BEGIN
    RETURN jsonb_build_object(
        'pointId', local_id::TEXT,
        'name', (SELECT concat_ws(' ', surname, first_name, patronymic) FROM logistics.workers WHERE worker_id = actor),
        'points', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', point_id::TEXT, 'name', point_name)
                      ORDER BY point_name), '[]'::JSONB)
                   FROM logistics.logisticspoints),
        'cargoTypes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', type_code, 'name', type_name)
                          ORDER BY type_name), '[]'::JSONB)
                       FROM logistics.cargotypes),
        'zones', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', zone_code, 'name', zone_name)
                      ORDER BY zone_name), '[]'::JSONB)
                  FROM logistics.zonetypes),
        'clients', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                       'id', client_id::TEXT, 'name', concat_ws(' ', surname, first_name, patronymic),
                       'phone', phone, 'email', email, 'passport', passport
                     ) ORDER BY surname, first_name, client_id), '[]'::JSONB)
                    FROM logistics.clients),
        'places', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                       'id', p.place_id::TEXT, 'code', p.place_code, 'zone', p.zone_code,
                       'occupied', EXISTS (SELECT FROM logistics.orderstorage AS s
                                           WHERE s.place_id = p.place_id AND s.removed_at IS NULL)
                   ) ORDER BY p.place_code), '[]'::JSONB)
                   FROM logistics.storageplaces AS p WHERE p.point_id = local_id),
        'orders', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                      'id', o.order_id::TEXT, 'track', o.track_number, 'origin', src.point_name,
                      'destination', dst.point_name, 'statusCode', pos.status_code, 'status', status.status_name,
                      'location', loc.point_name, 'here', COALESCE(pos.point_id = local_id, false),
                      'canGive', COALESCE(o.dest_point_id = local_id AND pos.status_code = 'READY_FOR_PICKUP', false),
                      'place', (SELECT place.place_code FROM logistics.orderstorage AS s
                          JOIN logistics.storageplaces AS place USING (place_id)
                          WHERE s.order_id = o.order_id AND s.removed_at IS NULL),
                      'comment', o.comment,
                      'commentAllowed', comments.order_id IS NOT NULL,
                      'history', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                          'label', os.status_name, 'at', h.changed_at, 'point', p.point_name
                        ) ORDER BY h.changed_at DESC, h.history_id DESC), '[]'::JSONB)
                        FROM logistics.orderstatushistory AS h
                        JOIN logistics.orderstatuses AS os USING (status_code)
                        JOIN logistics.logisticspoints AS p USING (point_id)
                        WHERE h.order_id = o.order_id)
                  ) ORDER BY o.created_at DESC, o.order_id DESC), '[]'::JSONB)
                  FROM logistics.orders AS o
                  JOIN logistics_ops.order_positions AS pos USING (order_id)
                  LEFT JOIN logistics.logisticspoints AS src ON src.point_id = o.origin_point_id
                  LEFT JOIN logistics.logisticspoints AS dst ON dst.point_id = o.dest_point_id
                  LEFT JOIN logistics.logisticspoints AS loc ON loc.point_id = pos.point_id
                  LEFT JOIN logistics.orderstatuses AS status ON status.status_code = pos.status_code
                  LEFT JOIN logistics_ops.destination_order_comments AS comments USING (order_id)
                  WHERE o.origin_point_id = local_id OR o.dest_point_id = local_id
                      OR pos.point_id = local_id OR EXISTS (
                          SELECT FROM logistics.ordertrips AS ot
                          JOIN logistics.trips AS t USING (trip_number)
                          JOIN logistics.routes AS r USING (route_code)
                          WHERE ot.order_id = o.order_id AND local_id IN (r.start_point_id, r.end_point_id)
                      )),
        'trips', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                      'id', t.trip_number::TEXT, 'route', r.route_name, 'planDepart', t.plan_depart_at,
                      'depart', t.depart_at, 'arrive', t.arrive_at,
                      'outgoing', r.start_point_id = local_id,
                      'cargo', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                          'id', o.order_id::TEXT, 'track', o.track_number
                       ) ORDER BY o.track_number), '[]'::JSONB)
                       FROM logistics.ordertrips AS ot JOIN logistics.orders AS o USING (order_id)
                       WHERE ot.trip_number = t.trip_number)
                  ) ORDER BY t.plan_depart_at DESC, t.trip_number DESC), '[]'::JSONB)
                  FROM logistics.trips AS t JOIN logistics.routes AS r USING (route_code)
                  WHERE r.start_point_id = local_id OR (r.end_point_id = local_id AND t.depart_at IS NOT NULL))
    );
END
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.save_client(actor BIGINT, data JSONB)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    client BIGINT := (data->>'id')::BIGINT;
BEGIN
    PERFORM logistics_ops.worker_point(actor);
    IF client IS NULL THEN
        INSERT INTO logistics.clients (surname, first_name, patronymic, phone, email, passport)
        VALUES (NULLIF(trim(data->>'surname'), ''), NULLIF(trim(data->>'firstName'), ''),
                NULLIF(trim(data->>'patronymic'), ''), data->>'phone',
                NULLIF(trim(data->>'email'), ''), NULLIF(trim(data->>'passport'), ''));
    ELSE
        IF (data->>'verified')::BOOLEAN IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'Подтвердите проверку контактов и документов.';
        END IF;
        UPDATE logistics.clients
        SET phone = data->>'phone', email = NULLIF(trim(data->>'email'), ''),
            passport = NULLIF(trim(data->>'passport'), '')
        WHERE client_id = client;
        IF NOT FOUND THEN RAISE EXCEPTION 'Клиент не найден на узле.'; END IF;
    END IF;
END
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.accept_order(actor BIGINT, data JSONB, INOUT track TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    local_id BIGINT := logistics_ops.worker_point(actor);
    new_order BIGINT;
BEGIN
    track := 'LGS-' || upper(substr(replace(gen_random_uuid()::TEXT, '-', ''), 1, 24));
    INSERT INTO logistics.orders (track_number, sender_id, recipient_id, cargo_type, acceptor_id,
        origin_point_id, dest_point_id, created_at, weight_kg, length_cm, width_cm, height_cm, decl_value, comment)
    VALUES (track, (data->>'senderId')::BIGINT, (data->>'recipientId')::BIGINT, data->>'cargoType', actor,
        local_id, (data->>'destinationId')::BIGINT, LOCALTIMESTAMP, (data->>'weight')::NUMERIC,
        (data->>'length')::NUMERIC, (data->>'width')::NUMERIC, (data->>'height')::NUMERIC,
        NULLIF(data->>'declared','')::NUMERIC, NULLIF(trim(data->>'comment'),''))
    RETURNING order_id INTO new_order;
    INSERT INTO logistics.orderstatushistory (order_id, status_code, point_id, worker_id, changed_at)
    VALUES (new_order, 'ACCEPTED', local_id, actor, LOCALTIMESTAMP);
END
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.save_place(actor BIGINT, data JSONB)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    local_id BIGINT := logistics_ops.worker_point(actor);
    place BIGINT := (data->>'id')::BIGINT;
BEGIN
    IF place IS NULL THEN
        INSERT INTO logistics.storageplaces (point_id, zone_code, place_code)
        VALUES (local_id, data->>'zone', trim(data->>'code'));
    ELSE
        UPDATE logistics.storageplaces SET zone_code = data->>'zone', place_code = trim(data->>'code')
        WHERE place_id = place AND point_id = local_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Место хранения этого пункта не найдено.'; END IF;
    END IF;
END
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.delete_place(actor BIGINT, place BIGINT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
BEGIN
    DELETE FROM logistics.storageplaces WHERE place_id = place AND point_id = logistics_ops.worker_point(actor);
    IF NOT FOUND THEN RAISE EXCEPTION 'Место хранения этого пункта не найдено.'; END IF;
END
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.store_order(actor BIGINT, target BIGINT, place BIGINT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    local_id BIGINT := logistics_ops.worker_point(actor);
    active_place BIGINT;
BEGIN
    PERFORM FROM logistics.orders WHERE order_id = target FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS (
        SELECT FROM logistics_ops.order_positions WHERE order_id = target AND point_id = local_id
        AND status_code IS DISTINCT FROM 'DELIVERED'
    ) THEN
        RAISE EXCEPTION 'Заказ должен находиться в этом пункте и ожидать дальнейшей обработки.';
    END IF;
    IF place IS NOT NULL AND NOT EXISTS (
        SELECT FROM logistics.storageplaces WHERE place_id = place AND point_id = local_id
    ) THEN RAISE EXCEPTION 'Выберите место хранения своего пункта.'; END IF;
    SELECT s.place_id INTO active_place
    FROM logistics.orderstorage AS s JOIN logistics.storageplaces AS p USING (place_id)
    WHERE s.order_id = target AND s.removed_at IS NULL AND p.point_id = local_id;
    IF active_place IS NOT NULL AND active_place = place THEN RETURN; END IF;
    UPDATE logistics.orderstorage AS s SET removed_at = LOCALTIMESTAMP
    WHERE s.order_id = target AND s.place_id = active_place AND s.removed_at IS NULL;
    IF place IS NOT NULL THEN
        INSERT INTO logistics.orderstorage (order_id, place_id, stored_at) VALUES (target, place, LOCALTIMESTAMP);
    ELSIF active_place IS NULL THEN
        RAISE EXCEPTION 'У заказа нет активной записи хранения в этом пункте.';
    END IF;
END
$function$;

CREATE OR REPLACE FUNCTION logistics_ops.verify_manifest(trip BIGINT, scanned TEXT[])
RETURNS VOID LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $function$
DECLARE
    expected TEXT[];
BEGIN
    SELECT array_agg(o.track_number::TEXT ORDER BY o.track_number) INTO expected
    FROM logistics.ordertrips AS ot JOIN logistics.orders AS o USING (order_id) WHERE ot.trip_number = trip;
    IF expected IS NULL OR expected IS DISTINCT FROM ARRAY(SELECT unnest(scanned) ORDER BY 1) THEN
        RAISE EXCEPTION 'Фактический состав отличается от утверждённого. Проверьте трек-номера и согласуйте расхождения с транспортным отделом.';
    END IF;
END
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.dispatch_trip(actor BIGINT, trip BIGINT, scans TEXT[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    local_id BIGINT := logistics_ops.worker_point(actor);
BEGIN
    PERFORM FROM logistics.trips AS t JOIN logistics.routes AS r USING (route_code)
    WHERE t.trip_number = trip AND r.start_point_id = local_id AND t.depart_at IS NULL FOR UPDATE OF t;
    IF NOT FOUND THEN RAISE EXCEPTION 'Можно отправить только подготовленный рейс своего пункта.'; END IF;
    PERFORM logistics_ops.verify_manifest(trip, scans);
    PERFORM FROM logistics.orders AS o JOIN logistics.ordertrips AS ot USING (order_id)
    WHERE ot.trip_number = trip ORDER BY o.order_id FOR UPDATE OF o;
    IF EXISTS (
        SELECT FROM logistics.ordertrips AS ot LEFT JOIN logistics_ops.orders_awaiting_transport AS p USING (order_id)
        WHERE ot.trip_number = trip AND p.point_id IS DISTINCT FROM local_id
    ) THEN RAISE EXCEPTION 'Один из заказов не ожидает перевозки в этом пункте. Проверьте состав с транспортным отделом.'; END IF;

    UPDATE logistics.orderstorage AS s SET removed_at = LOCALTIMESTAMP
    FROM logistics.ordertrips AS ot, logistics.storageplaces AS p
    WHERE s.order_id = ot.order_id AND ot.trip_number = trip AND s.place_id = p.place_id
      AND p.point_id = local_id AND s.removed_at IS NULL;
    UPDATE logistics.trips SET depart_at = LOCALTIMESTAMP, send_worker_id = actor WHERE trip_number = trip;
    -- Отложенный триггер t2 должен пометить состав в контексте прав этой процедуры.
    SET CONSTRAINTS logistics.mark_dispatched_orders IMMEDIATE;
    INSERT INTO logistics.orderstatushistory (order_id, status_code, point_id, worker_id, changed_at)
    SELECT order_id, 'IN_TRANSIT', local_id, actor, LOCALTIMESTAMP
    FROM logistics.ordertrips WHERE trip_number = trip;
END
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.accept_trip(actor BIGINT, trip BIGINT, scans TEXT[], places JSONB)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    local_id BIGINT := logistics_ops.worker_point(actor);
BEGIN
    PERFORM FROM logistics.trips AS t JOIN logistics_ops.incoming_trips AS incoming USING (trip_number)
    WHERE t.trip_number = trip AND t.arrive_at IS NULL FOR UPDATE OF t;
    IF NOT FOUND THEN RAISE EXCEPTION 'Рейс должен быть отгружен в этот пункт и ожидать приёмки.'; END IF;
    PERFORM logistics_ops.verify_manifest(trip, scans);
    PERFORM FROM logistics.orders AS o JOIN logistics.ordertrips AS ot USING (order_id)
    WHERE ot.trip_number = trip ORDER BY o.order_id FOR UPDATE OF o;
    IF EXISTS (
        SELECT FROM logistics.ordertrips AS ot
        LEFT JOIN logistics.storageplaces AS p ON p.place_id = (places->>ot.order_id::TEXT)::BIGINT
            AND p.point_id = local_id
        WHERE ot.trip_number = trip AND p.place_id IS NULL
    ) THEN RAISE EXCEPTION 'Укажите место хранения своего пункта для каждого заказа.'; END IF;

    UPDATE logistics_ops.incoming_trips SET arrive_at = LOCALTIMESTAMP, recv_worker_id = actor
    WHERE trip_number = trip AND arrive_at IS NULL;
    INSERT INTO logistics.orderstorage (order_id, place_id, stored_at)
    SELECT order_id, (places->>order_id::TEXT)::BIGINT, LOCALTIMESTAMP
    FROM logistics.ordertrips WHERE trip_number = trip;
    INSERT INTO logistics.orderstatushistory (order_id, status_code, point_id, worker_id, changed_at)
    SELECT o.order_id, CASE WHEN o.dest_point_id = local_id THEN 'READY_FOR_PICKUP'
                          ELSE 'ARRIVED_AT_INTERMEDIATE_POINT' END, local_id, actor, LOCALTIMESTAMP
    FROM logistics.ordertrips AS ot JOIN logistics.orders AS o USING (order_id) WHERE ot.trip_number = trip;
END
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.deliver_order(actor BIGINT, target BIGINT, recipient_phone TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    local_id BIGINT := logistics_ops.worker_point(actor);
BEGIN
    PERFORM FROM logistics.orders AS o JOIN logistics.clients AS c ON c.client_id = o.recipient_id
    WHERE o.order_id = target AND o.dest_point_id = local_id AND c.phone = recipient_phone FOR UPDATE OF o;
    IF NOT FOUND THEN RAISE EXCEPTION 'Сверьте телефон получателя и пункт выдачи.'; END IF;
    IF NOT EXISTS (
        SELECT FROM logistics_ops.order_positions
        WHERE order_id = target AND point_id = local_id AND status_code = 'READY_FOR_PICKUP'
    ) THEN RAISE EXCEPTION 'Заказ должен быть готов к выдаче на этом пункте.'; END IF;
    UPDATE logistics.orderstorage AS s SET removed_at = LOCALTIMESTAMP
    FROM logistics.storageplaces AS p
    WHERE s.order_id = target AND s.place_id = p.place_id AND p.point_id = local_id AND s.removed_at IS NULL;
    INSERT INTO logistics.orderstatushistory (order_id, status_code, point_id, worker_id, changed_at)
    VALUES (target, 'DELIVERED', local_id, actor, LOCALTIMESTAMP);
END
$function$;

GRANT EXECUTE ON FUNCTION logistics_ops.point_dashboard(BIGINT) TO logistics_portal_staff;
GRANT EXECUTE ON PROCEDURE logistics_ops.save_client(BIGINT, JSONB),
    logistics_ops.accept_order(BIGINT, JSONB, TEXT), logistics_ops.save_place(BIGINT, JSONB),
    logistics_ops.delete_place(BIGINT, BIGINT), logistics_ops.store_order(BIGINT, BIGINT, BIGINT),
    logistics_ops.dispatch_trip(BIGINT, BIGINT, TEXT[]),
    logistics_ops.accept_trip(BIGINT, BIGINT, TEXT[], JSONB),
    logistics_ops.deliver_order(BIGINT, BIGINT, TEXT) TO logistics_portal_staff;
GRANT SELECT (order_id), UPDATE (comment) ON logistics_ops.destination_order_comments TO logistics_portal_staff;
