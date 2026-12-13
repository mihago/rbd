import {randomBytes} from "node:crypto";
import {fileURLToPath} from "node:url";
import express, {type ErrorRequestHandler, type Request} from "express";
import {rateLimit} from "express-rate-limit";
import session from "express-session";
import {Pool} from "pg";
import type {Cabinet, LoginRole} from "../protocol.js";
import type {StaffRole} from "../staff-protocol.js";
import {createStaffAccount, getAdminAccess, readStaff} from "./admin.js";
import {readCabinet} from "./cabinet.js";
import {readAllEconomyTables, readEconomyTable} from "./economy-tables.js";
import {getStaffAccess, performStaffAction, readStaffCabinet, reportsForPeriod, staffError} from "./staff.js";
import {
  checkPassword, hashPassword, normalizeAdminLogin, normalizeLogin, revision, validEmail, validPassword,
} from "./credentials.js";

interface Identity {
  role: LoginRole;
  login: string;
  id: string;
  revision: string;
  staffRole?: StaffRole;
}

declare module "express-session" {
  interface SessionData {
    identity?: Identity;
  }
}

interface Credential {
  principal_id: string;
  password_hash: string;
  staff_role?: StaffRole;
}

const nodeId = process.env.LOGISTICS_NODE ?? "office";
const nodeNames = new Map([
  ["office", "Центральный офис"],
  ["moscow", "Москва"],
  ["tver", "Тверь"],
]);
const nodeName = nodeNames.get(nodeId);
if (!nodeName) throw new Error("Укажите подходящий LOGISTICS_NODE.");
const personalCabinetsAvailable = nodeId === "office";

const port = Number(process.env.PORT ?? "8080");
const host = process.env.HOST ?? "0.0.0.0";
const cookieName = "rbd_portal_" + nodeId;
const cookie = {httpOnly: true, sameSite: "strict" as const, path: "/"};
const db = new Pool({connectionTimeoutMillis: 4000, max: 8});
db.on("error", () => console.error("Потеряно соединение с локальной БД."));
const admin = await getAdminAccess(nodeId);
const staff = getStaffAccess(nodeId);
const dummyHash = await hashPassword(randomBytes(32).toString("hex"));

function personalCabinetRequiresOffice(role: LoginRole) {
  return !personalCabinetsAvailable && (role === "client" || role === "driver");
}

async function findCredential(role: LoginRole, login: string): Promise<Credential | undefined> {
  if (personalCabinetRequiresOffice(role)) return undefined;
  if (role === "admin") {
    return admin?.login === login
      ? {principal_id: admin.login, password_hash: admin.passwordHash}
      : undefined;
  }
  if (role === "staff" && !staff) return undefined;
  const statements = {
    client: "SELECT * FROM logistics_auth.client_credential($1)",
    driver: "SELECT * FROM logistics_auth.driver_credential($1)",
    staff: "SELECT * FROM logistics_auth.staff_credential($1)",
  };
  const query = statements[role];
  const {rows} = await db.query<Credential>(query, [login]);
  return rows[0];
}

async function currentIdentity(request: Request): Promise<Identity | undefined> {
  const identity = request.session.identity;
  if (!identity) return undefined;
  const credential = await findCredential(identity.role, identity.login);
  if (credential && credential.principal_id === identity.id && credential.staff_role === identity.staffRole
    && revision(credential.password_hash) === identity.revision) return identity;
  delete request.session.identity;
  return undefined;
}

const app = express();
app.disable("x-powered-by");
app.use((_request, response, next) => {
  response.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  });
  next();
});

const api = express.Router();
api.use((_request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
});
api.get("/node", (_request, response) => {
  response.json({name: nodeName, personalCabinetsAvailable, adminAvailable: admin !== null, staffAvailable: staff !== null});
});
api.use(session({
  name: cookieName,
  secret: process.env.SESSION_SECRET || randomBytes(32).toString("hex"),
  saveUninitialized: false,
  resave: false,
  cookie: {...cookie, maxAge: 8 * 60 * 60 * 1000},
}));

const loginLimit = rateLimit({
  windowMs: 60_000,
  limit: 12,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: {error: "Слишком много попыток. Повторите через минуту."},
});

api.post("/login", loginLimit, express.json({limit: "4kb"}), async (request, response) => {
  const {role, login, password} = (request.body ?? {}) as Record<string, unknown>;
  if ((role !== "client" && role !== "driver" && role !== "admin" && role !== "staff")
    || typeof login !== "string" || !validPassword(password)) {
    response.status(400).json({error: "Введите логин и пароль."});
    return;
  }
  if (personalCabinetRequiresOffice(role)) {
    response.status(403).json({error: "Вход для клиентов и водителей доступен в центральном офисе."});
    return;
  }
  const key = role === "admin" ? normalizeAdminLogin(login) : normalizeLogin(role === "staff" ? "worker" : role, login);
  if (!key) {
    const loginErrors = {
      client: "Проверьте номер телефона.",
      driver: "Проверьте табельный номер.",
      admin: "Проверьте логин администратора.",
      staff: "Проверьте табельный номер или служебный логин.",
    };
    response.status(400).json({error: loginErrors[role]});
    return;
  }

  const credential = await findCredential(role, key);
  const matches = await checkPassword(password, credential?.password_hash ?? dummyHash);
  if (!credential || !matches) {
    response.status(401).json({error: "Неверный логин или пароль."});
    return;
  }

  await new Promise<void>((resolve, reject) => {
    request.session.regenerate(error => error ? reject(error) : resolve());
  });
  request.session.identity = {
    role,
    login: key,
    id: credential.principal_id,
    revision: revision(credential.password_hash),
    staffRole: credential.staff_role,
  };
  response.status(204).end();
});

api.get("/cabinet", async (request, response) => {
  const identity = await currentIdentity(request);
  if (!identity) {
    response.status(401).json({error: "Войдите в кабинет."});
    return;
  }

  let cabinet: Cabinet | null = null;
  if (identity.role === "admin") {
    if (admin) cabinet = await readStaff(admin.db);
  } else if (identity.role === "staff") {
    if (staff && identity.staffRole) cabinet = await readStaffCabinet(staff, identity.staffRole, identity.id);
  } else {
    cabinet = await readCabinet(db, identity.role, identity.id);
  }
  if (!cabinet) {
    delete request.session.identity;
    response.status(401).json({error: "Войдите в кабинет заново."});
    return;
  }
  response.json(cabinet);
});

api.post("/staff/action", express.json({limit: "32kb"}), async (request, response) => {
  const identity = await currentIdentity(request);
  if (!staff || identity?.role !== "staff" || !identity.staffRole) {
    response.status(403).json({error: "Действие доступно сотруднику с соответствующей ролью."});
    return;
  }
  const message = await performStaffAction(staff, identity.staffRole, identity.id, request.body);
  response.json({message});
});

api.get("/staff/reports", async (request, response) => {
  const identity = await currentIdentity(request);
  if (!staff || identity?.role !== "staff" || identity.staffRole !== "economy") {
    response.status(403).json({error: "Отчёты доступны экономическому отделу."});
    return;
  }
  response.json(await reportsForPeriod(staff, request.query.from, request.query.to));
});

api.get<{table?: string}>(["/staff/tables", "/staff/tables/:table"], async (request, response) => {
  const identity = await currentIdentity(request);
  if (!staff || identity?.role !== "staff" || identity.staffRole !== "economy") {
    response.status(403).json({error: "Таблицы доступны экономическому отделу."});
    return;
  }
  const id = request.params.table;
  if (id === undefined) {
    response.json(await readAllEconomyTables(staff.local));
    return;
  }
  const table = await readEconomyTable(staff.local, id);
  if (!table) {
    response.status(404).json({error: "Таблица недоступна."});
    return;
  }
  response.json(table);
});

api.post("/admin/staff", express.json({limit: "4kb"}), async (request, response) => {
  const identity = await currentIdentity(request);
  if (!identity || identity.role !== "admin" || !admin) {
    response.status(403).json({error: "Действие доступно администратору ЦО."});
    return;
  }

  const {sourceTable, personnelNumber, email, password} = (request.body ?? {}) as Record<string, unknown>;
  if ((sourceTable !== "drivers" && sourceTable !== "workers")
    || typeof personnelNumber !== "string" || !validPassword(password)
    || (email !== undefined && typeof email !== "string")) {
    response.status(400).json({error: "Проверьте табельный номер, почту и пароль."});
    return;
  }
  const number = normalizeLogin(sourceTable === "drivers" ? "driver" : "worker", personnelNumber);
  const address = email?.trim() || null;
  if (!number || (address && !validEmail(address))) {
    response.status(400).json({error: "Проверьте табельный номер и почту."});
    return;
  }
  try {
    const created = await createStaffAccount(admin.db, sourceTable, number, address, await hashPassword(password));
    if (!created) {
      response.status(409).json({error: "Учётная запись уже создана."});
      return;
    }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "23503") {
      response.status(404).json({error: "Карточка сотрудника не найдена. Обновите список."});
      return;
    }
    throw error;
  }
  response.status(201).json({email: address});
});

api.post("/logout", async (request, response) => {
  await new Promise<void>((resolve, reject) => {
    request.session.destroy(error => error ? reject(error) : resolve());
  });
  response.clearCookie(cookieName, cookie).status(204).end();
});
api.use((_request, response) => {
  response.status(404).json({error: "Раздел не найден."});
});

app.use("/api", api);
app.use(express.static(fileURLToPath(new URL("../web", import.meta.url))));

const onError: ErrorRequestHandler = (error, _request, response, _next) => {
  const businessError = staffError(error);
  if (businessError) {
    response.status(businessError.status).json({error: businessError.message});
    return;
  }
  if (error.status === 400 || error.status === 413) {
    response.status(error.status).json({error: "Проверьте данные запроса."});
    return;
  }
  console.error("Ошибка кабинета", error.code ?? error.name ?? "unknown");
  response.status(503).json({error: "Не удалось получить данные локального узла. Попробуйте ещё раз."});
};
app.use(onError);
app.listen(port, host, () => console.log(`Кабинет «${nodeName}» открыт на порту ${port}`));
