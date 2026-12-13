CREATE OR REPLACE VIEW logistics_ops.report_points AS
SELECT point_id, point_name FROM logistics.logisticspoints;

CREATE OR REPLACE VIEW logistics_ops.report_orders AS
SELECT point_id, order_id, weight_kg, created_at
FROM logistics.orders AS o
JOIN logistics.logisticspoints AS p ON p.point_id = o.origin_point_id;

CREATE OR REPLACE VIEW logistics_ops.report_ready AS
SELECT o.track_number, p.point_name, event.changed_at AS ready_since
FROM (
    SELECT DISTINCT ON (order_id) order_id, point_id, status_code, changed_at
    FROM logistics.orderstatushistory ORDER BY order_id, changed_at DESC, history_id DESC
) AS event
JOIN logistics.orders AS o USING (order_id)
JOIN logistics.logisticspoints AS p USING (point_id)
WHERE event.status_code = 'READY_FOR_PICKUP';

CREATE OR REPLACE VIEW logistics_ops.report_places AS
SELECT p.point_name, z.zone_name, count(DISTINCT sp.place_id) AS total_places,
       count(DISTINCT s.place_id) AS occupied_places,
       count(DISTINCT sp.place_id) - count(DISTINCT s.place_id) AS free_places
FROM logistics.storageplaces AS sp JOIN logistics.logisticspoints AS p USING (point_id)
JOIN logistics.zonetypes AS z USING (zone_code)
LEFT JOIN logistics.orderstorage AS s ON s.place_id = sp.place_id AND s.removed_at IS NULL
GROUP BY p.point_id, p.point_name, z.zone_code, z.zone_name;

CREATE OR REPLACE VIEW logistics_ops.report_storage AS
SELECT p.point_name, s.removed_at, s.removed_at - s.stored_at AS duration
FROM logistics.orderstorage AS s JOIN logistics.storageplaces AS sp USING (place_id)
JOIN logistics.logisticspoints AS p USING (point_id) WHERE s.removed_at IS NOT NULL;

CREATE OR REPLACE VIEW logistics_ops.report_trip_load AS
SELECT t.trip_number, t.route_code, t.plan_depart_at, count(ot.order_id) AS order_count,
       COALESCE(sum(o.weight_kg), 0) AS cargo_weight_kg, v.load_kg AS capacity_kg,
       round(100 * COALESCE(sum(o.weight_kg),0) / v.load_kg, 2) AS load_pct
FROM logistics.trips AS t JOIN logistics.vehicles AS v USING (vehicle_id)
LEFT JOIN logistics.ordertrips AS ot USING (trip_number)
LEFT JOIN logistics.orders AS o USING (order_id)
GROUP BY t.trip_number, t.route_code, t.plan_depart_at, v.load_kg;

CREATE OR REPLACE VIEW logistics_ops.report_trip_times AS
SELECT trip_number, route_code, plan_depart_at, plan_arrive_at, depart_at, arrive_at,
       CASE WHEN arrive_at > plan_arrive_at THEN arrive_at - plan_arrive_at END AS delay_time
FROM logistics.trips;

CREATE OR REPLACE VIEW logistics_ops.report_deliveries AS
SELECT p.point_name, o.order_id, delivery.at AS delivered_at, delivery.at - o.created_at AS duration
FROM logistics.orders AS o JOIN logistics.logisticspoints AS p ON p.point_id = o.dest_point_id
JOIN LATERAL (
    SELECT min(changed_at) AS at FROM logistics.orderstatushistory AS h
    WHERE h.order_id = o.order_id AND h.status_code = 'DELIVERED'
) AS delivery ON delivery.at IS NOT NULL;

CREATE OR REPLACE VIEW logistics_ops.report_exchange AS
SELECT subname, last_msg_receipt_time
FROM pg_catalog.pg_stat_subscription WHERE worker_type = 'apply';

GRANT SELECT ON logistics_ops.report_points, logistics_ops.report_orders, logistics_ops.report_ready,
    logistics_ops.report_places, logistics_ops.report_storage, logistics_ops.report_trip_load,
    logistics_ops.report_trip_times, logistics_ops.report_deliveries, logistics_ops.report_exchange
    TO logistics_portal_staff;
