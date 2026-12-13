CREATE OR REPLACE VIEW logistics_ops.order_positions AS
SELECT o.order_id, current_place.point_id, last_event.status_code
FROM logistics.orders AS o
LEFT JOIN LATERAL (
    SELECT h.status_code FROM logistics.orderstatushistory AS h
    WHERE h.order_id = o.order_id ORDER BY h.changed_at DESC, h.history_id DESC LIMIT 1
) AS last_event ON true
LEFT JOIN LATERAL (
    SELECT event.point_id
    FROM (
        SELECT o.origin_point_id AS point_id, o.created_at AS at, 0 AS priority
        UNION ALL
        SELECT CASE WHEN h.status_code <> 'IN_TRANSIT' THEN h.point_id END, h.changed_at, 2
        FROM logistics.orderstatushistory AS h WHERE h.order_id = o.order_id
        UNION ALL
        SELECT p.point_id, s.stored_at, 3
        FROM logistics.orderstorage AS s JOIN logistics.storageplaces AS p USING (place_id)
        WHERE s.order_id = o.order_id AND s.removed_at IS NULL
        UNION ALL
        SELECT CASE WHEN t.arrive_at IS NOT NULL THEN r.end_point_id END,
               COALESCE(t.arrive_at, t.depart_at), 1
        FROM logistics.ordertrips AS ot
        JOIN logistics.trips AS t USING (trip_number)
        JOIN logistics.routes AS r USING (route_code)
        WHERE ot.order_id = o.order_id AND t.depart_at IS NOT NULL
    ) AS event
    ORDER BY event.at DESC, event.priority DESC LIMIT 1
) AS current_place ON true;

CREATE OR REPLACE VIEW logistics_ops.orders_awaiting_transport AS
SELECT p.order_id, p.point_id
FROM logistics_ops.order_positions AS p
JOIN logistics.orders AS o USING (order_id)
WHERE p.point_id <> o.dest_point_id
  AND (p.status_code IS NULL OR p.status_code NOT IN ('IN_TRANSIT', 'READY_FOR_PICKUP', 'DELIVERED'));
