import type {Pool, PoolClient} from "pg";
import type {Cell, Choice, DataTable} from "../staff-protocol.js";
import {readSnapshot, tableFromRows} from "./data-table.js";

const tables = [
  {id: "orders", title: "Заказы", view: "economy_orders"},
  {id: "order-history", title: "История статусов", view: "economy_order_history"},
  {id: "trips", title: "Рейсы", view: "economy_trips"},
  {id: "order-trips", title: "Заказы в рейсах", view: "economy_order_trips", order: "1, 2"},
  {id: "order-storage", title: "Хранение заказов", view: "economy_order_storage", order: "1, 3"},
  {id: "storage-places", title: "Места хранения", view: "economy_storage_places"},
  {id: "routes", title: "Маршруты", view: "economy_routes"},
  {id: "vehicles", title: "Автомобили", view: "economy_vehicles"},
  {id: "vehicle-types", title: "Типы автомобилей", view: "economy_vehicle_types"},
  {id: "points", title: "Логистические пункты", view: "economy_points"},
  {id: "workers", title: "Работники", view: "economy_workers"},
  {id: "drivers", title: "Водители", view: "economy_drivers"},
  {id: "cargo-types", title: "Типы грузов", view: "economy_cargo_types"},
  {id: "order-statuses", title: "Статусы заказов", view: "economy_order_statuses"},
  {id: "zone-types", title: "Типы зон", view: "economy_zone_types"},
];

export const economyTableChoices: Choice[] = tables.map(({id, title}) => ({id, name: title}));

async function readTable(db: Pool | PoolClient, table: (typeof tables)[number]) {
  const result = await db.query<Cell[]>({
    text: "SELECT * FROM logistics_ops." + table.view + " ORDER BY " + (table.order ?? "1"),
    rowMode: "array",
  });
  return tableFromRows(table.title, result);
}

export async function readEconomyTable(db: Pool, id: string) {
  const table = tables.find(candidate => candidate.id === id);
  return table ? readTable(db, table) : null;
}

export async function readAllEconomyTables(db: Pool): Promise<DataTable[]> {
  return readSnapshot(db, async connection => {
    const result: DataTable[] = [];
    for (const table of tables) result.push(await readTable(connection, table));
    return result;
  });
}
