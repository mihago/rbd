CREATE SCHEMA cohort;

CREATE VIEW cohort.routes AS
SELECT * FROM logistics.routes WHERE start_point_id IN (1, 2) AND end_point_id IN (1, 2);

CREATE VIEW cohort.trips AS
SELECT t.* FROM logistics.trips AS t JOIN cohort.routes AS r USING (route_code);

CREATE VIEW cohort.orders AS
SELECT o.*
FROM logistics.orders AS o
WHERE o.origin_point_id IN (1, 2) AND o.dest_point_id IN (1, 2)
  AND NOT EXISTS (
      SELECT 1
      FROM logistics.ordertrips AS ot
      WHERE ot.order_id = o.order_id
        AND NOT EXISTS (SELECT 1 FROM cohort.trips AS t WHERE t.trip_number = ot.trip_number)
  );

CREATE VIEW cohort.ordertrips AS
SELECT ot.*
FROM logistics.ordertrips AS ot
JOIN cohort.orders AS o USING (order_id)
JOIN cohort.trips AS t USING (trip_number);

-- Из состава рейса 10 уходят заказы, начавшие доставку в Ярославле.
-- Остаток грузоподъемности рассчитываем по сохраненному составу каждого рейса.
UPDATE logistics.trips AS t
SET remaining_capacity = v.load_kg - COALESCE((
    SELECT sum(o.weight_kg)
    FROM cohort.ordertrips AS ot
    JOIN cohort.orders AS o USING (order_id)
    WHERE ot.trip_number = t.trip_number
), 0)
FROM logistics.vehicles AS v
WHERE v.vehicle_id = t.vehicle_id AND t.trip_number IN (SELECT trip_number FROM cohort.trips);
