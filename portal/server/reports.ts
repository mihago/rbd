import type {Pool} from "pg";
import type {Cell, ReportsData} from "../staff-protocol.js";
import {readSnapshot, tableFromRows} from "./data-table.js";

interface Definition {
  title: string;
  columns: string[];
  query: string;
  byPeriod?: boolean;
}

function period(timestamp: string) {
  return `($1::date IS NULL OR ${timestamp} >= $1::date)
    AND ($2::date IS NULL OR ${timestamp} < $2::date + INTERVAL '1 day')`;
}

const definitions: Definition[] = [
  {
    title: "Заказы по пунктам отправления",
    columns: ["Пункт", "Принято заказов", "Общий вес, кг"],
    byPeriod: true,
    query: `SELECT p.point_name, count(o.order_id), COALESCE(sum(o.weight_kg), 0)
      FROM logistics_ops.report_points AS p
      LEFT JOIN logistics_ops.report_orders AS o ON o.point_id = p.point_id AND ${period("o.created_at")}
      GROUP BY p.point_id, p.point_name ORDER BY p.point_name`,
  },
  {
    title: "Готовые к выдаче заказы",
    columns: ["Трек-номер", "Пункт", "Готов с"],
    byPeriod: true,
    query: `SELECT track_number, point_name, ready_since::text
      FROM logistics_ops.report_ready WHERE ${period("ready_since")}
      ORDER BY point_name, ready_since`,
  },
  {
    title: "Текущая занятость мест хранения",
    columns: ["Пункт", "Зона", "Всего", "Занято", "Свободно"],
    query: `SELECT point_name, zone_name, total_places, occupied_places, free_places
      FROM logistics_ops.report_places ORDER BY point_name, zone_name`,
  },
  {
    title: "Длительность завершённого хранения",
    columns: ["Пункт", "Записей", "Среднее время"],
    byPeriod: true,
    query: `SELECT point_name, count(*), date_trunc('second', avg(duration))::text
      FROM logistics_ops.report_storage WHERE ${period("removed_at")} GROUP BY point_name ORDER BY point_name`,
  },
  {
    title: "Загрузка автомобилей по рейсам",
    columns: ["Рейс", "Маршрут", "Заказов", "Масса, кг", "Грузоподъёмность, кг", "Загрузка, %"],
    byPeriod: true,
    query: `SELECT trip_number, route_code, order_count, cargo_weight_kg, capacity_kg, load_pct
      FROM logistics_ops.report_trip_load WHERE ${period("plan_depart_at")} ORDER BY trip_number`,
  },
  {
    title: "Рейсы с опозданием",
    columns: ["Рейс", "Маршрут", "Прибытие по плану", "Фактическое прибытие", "Опоздание"],
    byPeriod: true,
    query: `SELECT trip_number, route_code, plan_arrive_at::text, arrive_at::text, delay_time::text
      FROM logistics_ops.report_trip_times WHERE delay_time IS NOT NULL AND ${period("arrive_at")}
      ORDER BY delay_time DESC, trip_number`,
  },
  {
    title: "Выдача заказов и длительность доставки",
    columns: ["Пункт выдачи", "Выдано заказов", "Среднее время доставки"],
    byPeriod: true,
    query: `SELECT point_name, count(order_id), date_trunc('second', avg(duration))::text
      FROM logistics_ops.report_deliveries WHERE ${period("delivered_at")} GROUP BY point_name ORDER BY point_name`,
  },
  {
    title: "Плановое и фактическое время рейсов",
    columns: ["Рейс", "Маршрут", "Отправление по плану", "Прибытие по плану", "Отправление", "Прибытие"],
    byPeriod: true,
    query: `SELECT trip_number, route_code, plan_depart_at::text, plan_arrive_at::text, depart_at::text, arrive_at::text
      FROM logistics_ops.report_trip_times WHERE ${period("plan_depart_at")} ORDER BY plan_depart_at DESC`,
  },
];

export async function readReports(db: Pool, from: string | null = null, to: string | null = null): Promise<ReportsData> {
  return readSnapshot(db, async connection => {
    const {rows: exchange} = await connection.query<ReportsData["exchange"][number]>(`
      SELECT CASE subname WHEN 'from_moscow' THEN 'Москва' WHEN 'from_tver' THEN 'Тверь' ELSE subname END AS source,
             to_char(last_msg_receipt_time AT TIME ZONE 'Europe/Moscow', 'DD.MM.YYYY HH24:MI:SS') AS received
      FROM logistics_ops.report_exchange ORDER BY subname`);
    const reports = [];
    for (const definition of definitions) {
      const result = await connection.query<Cell[]>({
        text: definition.query, rowMode: "array", values: definition.byPeriod ? [from, to] : [],
      });
      reports.push(tableFromRows(definition.title, result, definition.columns));
    }
    return {reports, exchange};
  });
}
