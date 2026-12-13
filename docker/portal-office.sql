CREATE OR REPLACE FUNCTION logistics_ops.hr_dashboard()
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
    SELECT jsonb_build_object(
        'points', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', point_id::TEXT, 'name', point_name)
                    ORDER BY point_name), '[]'::JSONB) FROM logistics.logisticspoints),
        'workers', (SELECT COALESCE(jsonb_agg(to_jsonb(w) || jsonb_build_object(
                      'worker_id', w.worker_id::TEXT, 'point_id', w.point_id::TEXT, 'point', p.point_name
                    ) ORDER BY w.surname, w.first_name, w.worker_code), '[]'::JSONB)
                    FROM logistics.workers AS w JOIN logistics.logisticspoints AS p USING (point_id)),
        'drivers', (SELECT COALESCE(jsonb_agg(to_jsonb(d)
                    ORDER BY d.surname, d.first_name, d.driver_code), '[]'::JSONB) FROM logistics.drivers AS d)
    )
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.save_worker(data JSONB)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    card logistics.workers := jsonb_populate_record(NULL::logistics.workers, data);
BEGIN
    IF card.worker_id IS NULL THEN
        INSERT INTO logistics.workers (worker_code, surname, first_name, patronymic, phone, point_id)
        VALUES (trim(card.worker_code), NULLIF(trim(card.surname), ''), NULLIF(trim(card.first_name), ''),
                NULLIF(trim(card.patronymic), ''), card.phone, card.point_id);
    ELSE
        UPDATE logistics.workers SET
            surname = NULLIF(trim(card.surname), ''), first_name = NULLIF(trim(card.first_name), ''),
            patronymic = NULLIF(trim(card.patronymic), ''), phone = card.phone, point_id = card.point_id
        WHERE worker_id = card.worker_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Карточка работника не найдена.'; END IF;
    END IF;
END
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.save_driver(data JSONB, editing TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    card logistics.drivers := jsonb_populate_record(NULL::logistics.drivers, data);
BEGIN
    IF editing IS NULL THEN
        INSERT INTO logistics.drivers (driver_code, surname, first_name, patronymic, phone, license_no, license_until)
        VALUES (trim(card.driver_code), NULLIF(trim(card.surname), ''), NULLIF(trim(card.first_name), ''),
                NULLIF(trim(card.patronymic), ''), card.phone, card.license_no, card.license_until);
    ELSE
        UPDATE logistics.drivers SET
            surname = NULLIF(trim(card.surname), ''), first_name = NULLIF(trim(card.first_name), ''),
            patronymic = NULLIF(trim(card.patronymic), ''), phone = card.phone,
            license_no = card.license_no, license_until = card.license_until
        WHERE driver_code = editing;
        IF NOT FOUND THEN RAISE EXCEPTION 'Карточка водителя не найдена.'; END IF;
    END IF;
END
$function$;

CREATE OR REPLACE VIEW logistics_ops.reference_registry AS
SELECT * FROM (VALUES
    ('points', 'logisticspoints', 'point_id', true, false, ARRAY['point_code','point_name','address','phone']),
    ('routes', 'routes', 'route_code', false, false, ARRAY['route_name','start_point_id','end_point_id','distance_km']),
    ('vehicles', 'vehicles', 'vehicle_id', true, false, ARRAY['vehicle_type','reg_number','vin','load_kg','volume_m3']),
    ('cargoTypes', 'cargotypes', 'type_code', false, true, ARRAY['type_name','description']),
    ('statuses', 'orderstatuses', 'status_code', false, true, ARRAY['status_name','description']),
    ('vehicleTypes', 'vehicletypes', 'type_name', false, true, ARRAY['description']),
    ('zones', 'zonetypes', 'zone_code', false, true, ARRAY['zone_name','description'])
) AS registry(kind, table_name, key_name, uses_identity, can_delete, fields);

CREATE OR REPLACE PROCEDURE logistics_ops.save_reference(kind TEXT, data JSONB, editing TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    spec RECORD;
    set_columns TEXT;
    changed INTEGER;
BEGIN
    SELECT * INTO spec FROM logistics_ops.reference_registry AS r WHERE r.kind = save_reference.kind;
    IF NOT FOUND THEN RAISE EXCEPTION 'Выберите логистический справочник.'; END IF;
    SELECT string_agg(format('%I', column_name), ', ' ORDER BY ordinality)
    INTO set_columns
    FROM unnest(spec.fields) WITH ORDINALITY AS field(column_name, ordinality);

    IF editing IS NULL THEN
        IF NOT spec.uses_identity THEN
            set_columns := format('%I, %s', spec.key_name, set_columns);
        END IF;
        EXECUTE format('INSERT INTO logistics.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::logistics.%1$I, $1)',
                       spec.table_name, set_columns) USING data;
    ELSE
        EXECUTE format('UPDATE logistics.%1$I SET (%2$s) = (SELECT %2$s FROM jsonb_populate_record(NULL::logistics.%1$I, $1)) WHERE %3$I::TEXT = $2',
                       spec.table_name, set_columns, spec.key_name) USING data, editing;
    END IF;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 1 THEN RAISE EXCEPTION 'Запись справочника не найдена.'; END IF;
END
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.delete_reference(kind TEXT, target TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    spec RECORD;
    changed INTEGER;
BEGIN
    SELECT * INTO spec FROM logistics_ops.reference_registry AS r WHERE r.kind = delete_reference.kind AND r.can_delete;
    IF NOT FOUND THEN RAISE EXCEPTION 'У этого справочника доступны добавление и изменение.'; END IF;
    IF spec.kind = 'statuses' AND target IN ('ACCEPTED','IN_TRANSIT','ARRIVED_AT_INTERMEDIATE_POINT','READY_FOR_PICKUP','DELIVERED') THEN
        RAISE EXCEPTION 'Этот статус используется в операциях доставки.';
    END IF;
    EXECUTE format('DELETE FROM logistics.%I WHERE %I::TEXT = $1', spec.table_name, spec.key_name) USING target;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 1 THEN RAISE EXCEPTION 'Запись справочника не найдена.'; END IF;
END
$function$;

CREATE OR REPLACE VIEW logistics_ops.transport_routes AS
SELECT route_code, start_point_id FROM logistics.routes;

CREATE OR REPLACE FUNCTION logistics_ops.transport_dashboard()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    spec RECORD;
    categories JSONB := '{}'::JSONB;
    entries JSONB;
BEGIN
    FOR spec IN SELECT * FROM logistics_ops.reference_registry LOOP
        EXECUTE format('SELECT COALESCE(jsonb_agg(to_jsonb(row) || jsonb_build_object(%1$L, row.%1$I::TEXT) ORDER BY row.%1$I), $1) FROM logistics.%2$I AS row',
                       spec.key_name, spec.table_name) INTO entries USING '[]'::JSONB;
        categories := categories || jsonb_build_object(spec.kind, entries);
    END LOOP;
    RETURN jsonb_build_object(
        'references', categories,
        'workers', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                       'id', w.worker_id::TEXT, 'pointId', w.point_id::TEXT,
                       'name', concat_ws(' ', w.surname, w.first_name, w.patronymic)
                     ) ORDER BY w.surname, w.first_name), '[]'::JSONB) FROM logistics.workers AS w),
        'drivers', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                       'id', d.driver_code, 'name', concat_ws(' ', d.surname, d.first_name, d.patronymic)
                     ) ORDER BY d.surname, d.first_name), '[]'::JSONB) FROM logistics.drivers AS d),
        'orders', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                      'id', o.order_id::TEXT, 'track', o.track_number, 'pointId', p.point_id::TEXT,
                      'destination', dst.point_name, 'weight', o.weight_kg
                  ) ORDER BY o.track_number), '[]'::JSONB)
                  FROM logistics.orders AS o
                  JOIN logistics_ops.orders_awaiting_transport AS p USING (order_id)
                  JOIN logistics.logisticspoints AS dst ON dst.point_id = o.dest_point_id),
        'trips', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                      'id', t.trip_number::TEXT, 'route', t.route_code, 'routeName', r.route_name,
                      'driver', t.driver_code, 'vehicle', t.vehicle_id::TEXT, 'worker', t.send_worker_id::TEXT,
                      'planDepart', t.plan_depart_at, 'planArrive', t.plan_arrive_at,
                      'depart', t.depart_at, 'arrive', t.arrive_at, 'capacity', t.remaining_capacity,
                      'orderIds', (SELECT COALESCE(jsonb_agg(ot.order_id::TEXT ORDER BY ot.order_id), '[]'::JSONB)
                                   FROM logistics.ordertrips AS ot WHERE ot.trip_number = t.trip_number)
                  ) ORDER BY t.plan_depart_at DESC, t.trip_number DESC), '[]'::JSONB)
                  FROM logistics.trips AS t JOIN logistics.routes AS r USING (route_code))
    );
END
$function$;

\ir portal-reports.sql
\ir portal-economy-tables.sql

GRANT EXECUTE ON FUNCTION logistics_ops.hr_dashboard(), logistics_ops.transport_dashboard() TO logistics_portal_staff;
GRANT EXECUTE ON PROCEDURE logistics_ops.save_worker(JSONB), logistics_ops.save_driver(JSONB, TEXT),
    logistics_ops.save_reference(TEXT, JSONB, TEXT), logistics_ops.delete_reference(TEXT, TEXT)
    TO logistics_portal_staff;
GRANT SELECT ON logistics_ops.transport_routes TO logistics_portal_staff;
