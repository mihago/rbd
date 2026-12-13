import type {Pool} from "pg";
import type {Cabinet, Order, Role, Trip} from "../protocol.js";

type ClientCabinet = Extract<Cabinet, {role: "client"}>;
type DriverCabinet = Extract<Cabinet, {role: "driver"}>;

type OrderRow = Omit<Order, "location"> & {
  storage: {point: string; at: string} | null;
  movement: {
    origin: string | null;
    destination: string | null;
    departed: string;
    arrived: string | null;
  } | null;
};

const ordersQuery = `
SELECT o.track_number AS "trackNumber",
       (o.sender_id = $1) AS sent, (o.recipient_id = $1) AS received,
       start.point_name AS origin, destination.point_name AS destination,
       to_char(o.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS "createdAt",
       COALESCE(events.history, '[]'::jsonb) AS history,
       storage.location AS storage, movement.location AS movement
FROM logistics.orders AS o
LEFT JOIN logistics.logisticspoints AS start ON start.point_id = o.origin_point_id
LEFT JOIN logistics.logisticspoints AS destination ON destination.point_id = o.dest_point_id
LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
        'code', h.status_code, 'label', COALESCE(s.status_name, h.status_code),
        'point', p.point_name, 'at', to_char(h.changed_at, 'YYYY-MM-DD"T"HH24:MI:SS.US')
    ) ORDER BY h.changed_at DESC, h.history_id DESC) AS history
    FROM logistics.orderstatushistory AS h
    LEFT JOIN logistics.orderstatuses AS s USING (status_code)
    LEFT JOIN logistics.logisticspoints AS p ON p.point_id = h.point_id
    WHERE h.order_id = o.order_id
) AS events ON true
LEFT JOIN LATERAL (
    SELECT jsonb_build_object(
        'point', p.point_name, 'at', to_char(s.stored_at, 'YYYY-MM-DD"T"HH24:MI:SS.US')
    ) AS location
    FROM logistics.orderstorage AS s
    JOIN logistics.storageplaces AS place USING (place_id)
    JOIN logistics.logisticspoints AS p USING (point_id)
    WHERE s.order_id = o.order_id AND s.removed_at IS NULL
    ORDER BY s.stored_at DESC
    LIMIT 1
) AS storage ON true
LEFT JOIN LATERAL (
    SELECT jsonb_build_object(
        'origin', departure.point_name, 'destination', arrival.point_name,
        'departed', to_char(t.depart_at, 'YYYY-MM-DD"T"HH24:MI:SS.US'),
        'arrived', to_char(t.arrive_at, 'YYYY-MM-DD"T"HH24:MI:SS.US')
    ) AS location
    FROM logistics.ordertrips AS ot
    JOIN logistics.trips AS t USING (trip_number)
    LEFT JOIN logistics.routes AS r ON r.route_code = t.route_code
    LEFT JOIN logistics.logisticspoints AS departure ON departure.point_id = r.start_point_id
    LEFT JOIN logistics.logisticspoints AS arrival ON arrival.point_id = r.end_point_id
    WHERE ot.order_id = o.order_id AND t.depart_at IS NOT NULL
    ORDER BY COALESCE(t.arrive_at, t.depart_at) DESC, t.trip_number DESC
    LIMIT 1
) AS movement ON true
WHERE o.sender_id = $1 OR o.recipient_id = $1
ORDER BY o.created_at DESC, o.order_id DESC`;

const tripsQuery = `
SELECT t.trip_number::text AS number, r.route_name AS route,
       CASE WHEN departure.point_id IS NOT NULL THEN jsonb_build_object(
           'name', departure.point_name, 'address', departure.address, 'phone', departure.phone
       ) END AS origin,
       CASE WHEN arrival.point_id IS NOT NULL THEN jsonb_build_object(
           'name', arrival.point_name, 'address', arrival.address, 'phone', arrival.phone
       ) END AS destination,
       v.reg_number AS "regNumber", v.vehicle_type AS "vehicleType",
       to_char(t.plan_depart_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS "planDepart",
       to_char(t.plan_arrive_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS "planArrive",
       to_char(t.depart_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS departed,
       to_char(t.arrive_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS arrived,
       COALESCE(manifest.cargo, '[]'::jsonb) AS cargo
FROM logistics.trips AS t
LEFT JOIN logistics.routes AS r ON r.route_code = t.route_code
LEFT JOIN logistics.vehicles AS v ON v.vehicle_id = t.vehicle_id
LEFT JOIN logistics.logisticspoints AS departure ON departure.point_id = r.start_point_id
LEFT JOIN logistics.logisticspoints AS arrival ON arrival.point_id = r.end_point_id
LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
        'trackNumber', o.track_number, 'type', COALESCE(c.type_name, o.cargo_type),
        'weight', o.weight_kg, 'length', o.length_cm,
        'width', o.width_cm, 'height', o.height_cm
    ) ORDER BY o.track_number) AS cargo
    FROM logistics.ordertrips AS ot
    JOIN logistics.orders AS o USING (order_id)
    LEFT JOIN logistics.cargotypes AS c ON c.type_code = o.cargo_type
    WHERE ot.trip_number = t.trip_number
) AS manifest ON true
WHERE t.driver_code = $1
ORDER BY t.plan_depart_at DESC, t.trip_number DESC`;

function orderWithLocation(row: OrderRow): Order {
  const {storage, movement, ...order} = row;
  const status = order.history[0];
  if (status?.code === "DELIVERED") {
    return {...order, location: status.point ?? order.destination};
  }

  const route = movement?.origin && movement.destination
    ? "В пути · " + movement.origin + " — " + movement.destination
    : "В пути";
  const evidence: {at: string; location: string | null}[] = [];
  if (storage) evidence.push({at: storage.at, location: storage.point});
  if (movement) {
    evidence.push({
      at: movement.arrived ?? movement.departed,
      location: movement.arrived ? movement.destination : route,
    });
  }
  if (status) {
    evidence.push({
      at: status.at,
      location: status.code === "IN_TRANSIT" ? (movement?.arrived ? "В пути" : route) : status.point,
    });
  }
  evidence.push({at: order.createdAt, location: order.origin});
  evidence.sort((a, b) => b.at.localeCompare(a.at));
  return {...order, location: evidence[0].location};
}

export async function readCabinet(db: Pool, role: Role, id: string): Promise<Cabinet | null> {
  if (role === "client") {
    const {rows: [profile]} = await db.query<ClientCabinet["profile"]>(`
      SELECT concat_ws(' ', surname, first_name, patronymic) AS name, phone, email
      FROM logistics.clients WHERE client_id = $1`, [id]);
    if (!profile) return null;
    const {rows} = await db.query<OrderRow>(ordersQuery, [id]);
    return {role, profile, orders: rows.map(orderWithLocation)};
  }

  const {rows: [profile]} = await db.query<DriverCabinet["profile"]>(`
    SELECT concat_ws(' ', surname, first_name, patronymic) AS name, phone,
           driver_code AS "driverCode", license_no AS license,
           to_char(license_until, 'YYYY-MM-DD') AS "licenseUntil"
    FROM logistics.drivers WHERE driver_code = $1`, [id]);
  if (!profile) return null;
  const {rows: trips} = await db.query<Trip>(tripsQuery, [id]);
  return {role, profile, trips};
}
