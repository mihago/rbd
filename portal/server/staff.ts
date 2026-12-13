import {Pool} from "pg";
import type {HrData, PointData, StaffCabinet, StaffRole, TransportData} from "../staff-protocol.js";
import {normalizeLogin} from "./credentials.js";
import {economyTableChoices} from "./economy-tables.js";
import {readReports} from "./reports.js";

type Input = Record<string, unknown>;

export class StaffInputError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function getStaffAccess(node: string) {
  const password = process.env.PORTAL_STAFF_DB_PASSWORD;
  if (!password) return null;

  function open(host?: string) {
    const pool = new Pool({host, user: "logistics_portal_staff", password, connectionTimeoutMillis: 4000, max: 5});
    pool.on("error", () => console.error("Потеряно служебное соединение с БД."));
    return pool;
  }

  return {
    local: open(),
    points: node === "office" ? new Map([["1", open("moscow")], ["2", open("tver")]]) : null,
  };
}

export type StaffAccess = NonNullable<ReturnType<typeof getStaffAccess>>;

async function readData<T>(db: Pool, query: string, parameters: string[] = []): Promise<T> {
  const {rows: [row]} = await db.query<{data: T}>(query, parameters);
  return row.data;
}

export async function readStaffCabinet(access: StaffAccess, role: StaffRole, id: string): Promise<StaffCabinet> {
  const db = access.local;
  switch (role) {
    case "point":
      return {role, data: await readData<PointData>(db, "SELECT logistics_ops.point_dashboard($1) AS data", [id])};
    case "hr":
      return {role, data: await readData<HrData>(db, "SELECT logistics_ops.hr_dashboard() AS data")};
    case "transport":
      return {role, data: await readData<TransportData>(db, "SELECT logistics_ops.transport_dashboard() AS data")};
    case "economy":
      return {role, data: await readReports(db), tables: economyTableChoices};
  }
}

function object(value: unknown): Input {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new StaffInputError("Проверьте заполненные поля.");
  }
  return value as Input;
}

function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new StaffInputError("Заполните обязательные поля.");
  return value.trim();
}

function optional(value: unknown): string | null {
  return typeof value === "string" ? value.trim() || null : null;
}

function phone(value: unknown): string {
  const normalized = normalizeLogin("client", text(value));
  if (!normalized) throw new StaffInputError("Проверьте телефон.");
  return normalized;
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== "string" || !item.trim())) {
    throw new StaffInputError("Проверьте список заказов.");
  }
  return value.map(text);
}

interface Command {
  sql: string;
  parameters(actor: string, data: Input): unknown[];
}

const pointCommands: Record<string, Command> = {
  saveClient: {sql: "CALL logistics_ops.save_client($1,$2)", parameters: (id, data) => [id, {...data, phone: phone(data.phone)}]},
  acceptOrder: {sql: "CALL logistics_ops.accept_order($1,$2,NULL::text)", parameters: (id, data) => [id, data]},
  savePlace: {sql: "CALL logistics_ops.save_place($1,$2)", parameters: (id, data) => [id, data]},
  deletePlace: {sql: "CALL logistics_ops.delete_place($1,$2)", parameters: (id, data) => [id, text(data.id)]},
  storeOrder: {sql: "CALL logistics_ops.store_order($1,$2,$3)", parameters: (id, data) => [id, text(data.id), optional(data.place)]},
  dispatchTrip: {sql: "CALL logistics_ops.dispatch_trip($1,$2,$3)", parameters: (id, data) => [id, text(data.id), strings(data.scans)]},
  acceptTrip: {sql: "CALL logistics_ops.accept_trip($1,$2,$3,$4)", parameters: (id, data) => [id, text(data.id), strings(data.scans), object(data.places)]},
  deliverOrder: {sql: "CALL logistics_ops.deliver_order($1,$2,$3)", parameters: (id, data) => [id, text(data.id), phone(data.phone)]},
};

const hrCommands: Record<string, Command> = {
  saveWorker: {sql: "CALL logistics_ops.save_worker($1)", parameters: (_id, data) => [{...data, phone: phone(data.phone)}]},
  saveDriver: {sql: "CALL logistics_ops.save_driver($1,$2)", parameters: (_id, data) => [{...data, phone: phone(data.phone)}, optional(data.editing)]},
};

const transportCommands: Record<string, Command> = {
  saveReference: {sql: "CALL logistics_ops.save_reference($1,$2,$3)", parameters: (_id, data) => [text(data.kind), object(data.fields), optional(data.editing)]},
  deleteReference: {sql: "CALL logistics_ops.delete_reference($1,$2)", parameters: (_id, data) => [text(data.kind), text(data.id)]},
};

const commandsByRole = {point: pointCommands, hr: hrCommands, transport: transportCommands, economy: {}};

async function planTrip(access: StaffAccess, data: Input) {
  const route = text(data.route);
  const driver = text(data.driver);
  const vehicle = text(data.vehicle);
  const leaving = text(data.planDepart);
  const arriving = text(data.planArrive);
  const editing = optional(data.id);
  if (!access.points) throw new StaffInputError("Планирование выполняется в ЦО.", 403);
  const connection = await access.local.connect();
  try {
    await connection.query("BEGIN");
    // ЦО сериализует планирование. Проверки выполняются на обоих источниках текущих планов.
    await connection.query("SELECT pg_advisory_xact_lock(346012, 1)");
    const {rows: [row]} = await connection.query<{point: string}>(
      "SELECT start_point_id::text AS point FROM logistics_ops.transport_routes WHERE route_code=$1", [route],
    );
    const writer = row && access.points.get(row.point);
    if (!writer) throw new StaffInputError("Для начала этого маршрута на стенде нет подключённого узла.");
    const results = await Promise.all([...access.points.values()].map(db => db.query<{conflict: boolean}>(
      "SELECT logistics_ops.trip_slot_conflicts($1,$2,$3,$4,$5) AS conflict",
      [editing, driver, vehicle, leaving, arriving],
    )));
    if (results.some(result => result.rows[0].conflict)) {
      throw new StaffInputError("Водитель или автомобиль уже назначен на это время.", 409);
    }
    const {rows: [trip]} = await writer.query<{planned_trip: string}>(
      "CALL logistics_ops.plan_trip($1,$2)", [{...data, orderIds: strings(data.orderIds)}, editing],
    );
    await connection.query("COMMIT");
    return "Рейс № " + trip.planned_trip + " сохранён на узле отправления.";
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
}

export async function performStaffAction(
  access: StaffAccess, role: StaffRole, actor: string, request: unknown,
): Promise<string> {
  const body = object(request);
  const operation = text(body.operation);
  const data = object(body.data);
  if (role === "transport" && operation === "planTrip") return planTrip(access, data);
  if (role === "point" && operation === "updateComment") {
    const saved = await access.local.query(
      "UPDATE logistics_ops.destination_order_comments SET comment=$1 WHERE order_id=$2",
      [optional(data.comment), text(data.id)],
    );
    if (!saved.rowCount) throw new StaffInputError("Комментарий доступен для принятого заказа в подготовленном исходящем рейсе.", 409);
    return "Комментарий сохранён.";
  }
  const allowed = commandsByRole[role];
  if (!Object.hasOwn(allowed, operation)) throw new StaffInputError("Действие недоступно для этой роли.", 403);
  const command = (allowed as Record<string, Command>)[operation];
  const {rows: [created]} = await access.local.query<{track?: string}>(command.sql, command.parameters(actor, data));
  return created?.track ? "Заказ " + created.track + " принят." : "Изменения сохранены.";
}

function optionalDate(value: unknown): string | null {
  if (value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) {
    throw new StaffInputError("Укажите даты в календаре.");
  }
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new StaffInputError("Проверьте дату периода.");
  }
  return value;
}

export function reportsForPeriod(access: StaffAccess, first: unknown, last: unknown) {
  const from = optionalDate(first);
  const to = optionalDate(last);
  if (from && to && to < from) throw new StaffInputError("Конец периода должен быть позже начала.");
  return readReports(access.local, from, to);
}

export function staffError(error: unknown): StaffInputError | null {
  if (error instanceof StaffInputError) return error;
  if (!(error instanceof Error) || !("code" in error)) return null;
  const messages: Record<string, string> = {
    "23502": "Заполните обязательные поля.",
    "23503": "Связанные данные должны существовать на этом узле. Используемые записи сохраняются в базе.",
    "23505": "Запись с таким значением уже существует.",
    "23514": "Проверьте заполненные поля и допустимые значения.",
    "23P01": "Водитель или автомобиль уже назначен на это время.",
    "22001": "Одно из полей превышает допустимую длину.",
    "22007": "Проверьте дату и время.",
    "22008": "Проверьте дату и время.",
    "22P02": "Проверьте формат чисел и дат.",
    "42501": "Действие недоступно для этой роли или пункта.",
  };
  if (error.code === "P0001") return new StaffInputError(error.message, 409);
  if (typeof error.code === "string" && messages[error.code]) {
    return new StaffInputError(messages[error.code], error.code === "42501" ? 403 : 409);
  }
  return null;
}
