CREATE OR REPLACE FUNCTION logistics_ops.trip_slot_conflicts(
    editing BIGINT, planned_driver TEXT, planned_vehicle BIGINT, leaving TIMESTAMP, arriving TIMESTAMP
)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$
    SELECT EXISTS (
        SELECT FROM logistics.trips AS t JOIN logistics.routes AS r USING (route_code)
        JOIN logistics_ops.local_node AS n ON n.point_id = r.start_point_id
        WHERE t.trip_number IS DISTINCT FROM editing
          AND (t.driver_code = planned_driver OR t.vehicle_id = planned_vehicle)
          AND t.plan_depart_at < arriving AND leaving < t.plan_arrive_at
    )
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.set_manifest(trip BIGINT, orders_to_load BIGINT[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    local_id BIGINT := (SELECT point_id FROM logistics_ops.local_node);
    capacity INT;
    available_volume NUMERIC;
    cargo_mass NUMERIC;
    cargo_volume NUMERIC;
BEGIN
    SELECT v.load_kg, v.volume_m3 INTO capacity, available_volume
    FROM logistics.trips AS t JOIN logistics.routes AS r USING (route_code)
    JOIN logistics.vehicles AS v USING (vehicle_id)
    WHERE t.trip_number = trip AND r.start_point_id = local_id AND t.depart_at IS NULL FOR UPDATE OF t;
    IF NOT FOUND THEN RAISE EXCEPTION 'Состав меняется на узле отправления до отгрузки.'; END IF;
    IF cardinality(orders_to_load) <> (SELECT count(DISTINCT id) FROM unnest(orders_to_load) AS item(id)) THEN
        RAISE EXCEPTION 'Один заказ можно включить в состав только один раз.';
    END IF;
    PERFORM FROM logistics.orders AS o WHERE o.order_id = ANY(orders_to_load)
    ORDER BY o.order_id FOR UPDATE OF o;
    IF EXISTS (
        SELECT FROM unnest(orders_to_load) AS item(id)
        LEFT JOIN logistics_ops.orders_awaiting_transport AS p ON p.order_id = item.id
        WHERE p.point_id IS DISTINCT FROM local_id
    ) THEN RAISE EXCEPTION 'В состав входят только заказы, ожидающие перевозки в пункте отправления.'; END IF;
    IF EXISTS (
        SELECT FROM logistics.ordertrips AS ot JOIN logistics.trips AS t USING (trip_number)
        JOIN logistics.routes AS r USING (route_code)
        WHERE ot.order_id = ANY(orders_to_load) AND ot.trip_number <> trip
          AND t.depart_at IS NULL AND r.start_point_id = local_id
    ) THEN RAISE EXCEPTION 'Один из заказов уже включён в другой подготовленный рейс.'; END IF;

    SELECT COALESCE(sum(o.weight_kg), 0), COALESCE(sum(o.length_cm * o.width_cm * o.height_cm / 1000000), 0)
    INTO cargo_mass, cargo_volume FROM logistics.orders AS o WHERE o.order_id = ANY(orders_to_load);
    IF cargo_mass > capacity OR cargo_volume > available_volume THEN
        RAISE EXCEPTION 'Состав превышает грузоподъёмность или полезный объём автомобиля.';
    END IF;
    DELETE FROM logistics.ordertrips AS ot WHERE ot.trip_number = trip AND NOT (ot.order_id = ANY(orders_to_load));
    INSERT INTO logistics.ordertrips (order_id, trip_number)
    SELECT id, trip FROM unnest(orders_to_load) AS item(id) ON CONFLICT DO NOTHING;
    UPDATE logistics.trips SET remaining_capacity = capacity - cargo_mass WHERE trip_number = trip;
END
$function$;

CREATE OR REPLACE PROCEDURE logistics_ops.plan_trip(data JSONB, INOUT planned_trip BIGINT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
    local_id BIGINT := (SELECT point_id FROM logistics_ops.local_node);
    new_route TEXT := data->>'route';
    new_driver TEXT := data->>'driver';
    new_vehicle BIGINT := (data->>'vehicle')::BIGINT;
    new_worker BIGINT := (data->>'worker')::BIGINT;
    leaving TIMESTAMP := (data->>'planDepart')::TIMESTAMP;
    arriving TIMESTAMP := (data->>'planArrive')::TIMESTAMP;
    chosen_orders BIGINT[];
BEGIN
    IF leaving IS NULL OR arriving IS NULL OR arriving <= leaving THEN
        RAISE EXCEPTION 'Плановое прибытие должно быть позже отправления.';
    END IF;
    IF NOT EXISTS (SELECT FROM logistics.routes WHERE route_code = new_route AND start_point_id = local_id) THEN
        RAISE EXCEPTION 'Рейс создаётся на узле начала маршрута. Проверьте репликацию справочника.';
    END IF;
    IF NOT EXISTS (SELECT FROM logistics.workers WHERE worker_id = new_worker AND point_id = local_id) THEN
        RAISE EXCEPTION 'Укажите сотрудника пункта отправления.';
    END IF;
    IF NOT EXISTS (SELECT FROM logistics.drivers WHERE driver_code = new_driver AND license_until >= leaving::DATE) THEN
        RAISE EXCEPTION 'Удостоверение водителя должно действовать в день отправления.';
    END IF;
    IF logistics_ops.trip_slot_conflicts(planned_trip, new_driver, new_vehicle, leaving, arriving) THEN
        RAISE EXCEPTION 'Водитель или автомобиль уже назначен на это время.';
    END IF;
    IF planned_trip IS NULL THEN
        INSERT INTO logistics.trips (route_code, vehicle_id, driver_code, send_worker_id, plan_depart_at, plan_arrive_at)
        VALUES (new_route, new_vehicle, new_driver, new_worker, leaving, arriving)
        RETURNING trip_number INTO planned_trip;
    ELSE
        UPDATE logistics.trips AS t
        SET route_code = new_route, vehicle_id = new_vehicle, driver_code = new_driver,
            send_worker_id = new_worker, plan_depart_at = leaving, plan_arrive_at = arriving
        FROM logistics.routes AS r
        WHERE t.route_code = r.route_code AND r.start_point_id = local_id
            AND t.trip_number = planned_trip AND t.depart_at IS NULL;
        IF NOT FOUND THEN RAISE EXCEPTION 'Можно изменить только подготовленный рейс этого узла.'; END IF;
    END IF;
    SELECT ARRAY(SELECT value::BIGINT FROM jsonb_array_elements_text(data->'orderIds')) INTO chosen_orders;
    CALL logistics_ops.set_manifest(planned_trip, chosen_orders);
END
$function$;

GRANT EXECUTE ON FUNCTION logistics_ops.trip_slot_conflicts(BIGINT, TEXT, BIGINT, TIMESTAMP, TIMESTAMP)
    TO logistics_portal_staff;
GRANT EXECUTE ON PROCEDURE logistics_ops.plan_trip(JSONB, BIGINT) TO logistics_portal_staff;
