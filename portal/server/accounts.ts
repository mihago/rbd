import {randomBytes} from "node:crypto";
import {Pool} from "pg";
import {hashPassword, normalizeAdminLogin, normalizeLogin, validEmail, validPassword} from "./credentials.js";
import {seedDemoAccounts} from "./demo-accounts.js";

const [, , action, kind, input, email] = process.argv;
const databaseConfig = {
  host: process.env.PGHOST ?? "office",
  database: process.env.POSTGRES_DB ?? "logistics",
  user: process.env.POSTGRES_USER ?? "postgres",
  password: process.env.POSTGRES_PASSWORD,
  connectionTimeoutMillis: 5000,
};

async function readPassword(): Promise<string> {
  process.stdin.setEncoding("utf8");
  let input = "";
  for await (const chunk of process.stdin) {
    input += chunk;
    if (Buffer.byteLength(input) > 258) throw new Error("Пароль слишком длинный.");
  }
  const password = input.replace(/\r?\n$/, "");
  if (!validPassword(password)) throw new Error("Передайте пароль через стандартный ввод.");
  return password;
}

async function run() {
  if (action === "admin-env") {
    const login = normalizeAdminLogin(kind ?? "");
    if (!login) throw new Error("Укажите логин после admin-env.");
    const hash = await hashPassword(await readPassword());
    console.log("PORTAL_ADMIN_LOGIN='" + login + "'");
    console.log("PORTAL_ADMIN_PASSWORD_HASH='" + hash + "'");
    console.log("PORTAL_ADMIN_DB_PASSWORD='" + randomBytes(32).toString("hex") + "'");
    return;
  }
  if (action === "seed-demo") {
    const seed = await readPassword();
    if (!/^[a-f0-9]{64}$/.test(seed)) throw new Error("Передайте 32-байтный ключ учебных учёток через stdin.");
    const logins = await seedDemoAccounts(databaseConfig, seed);
    console.log(Buffer.from(JSON.stringify(logins), "utf8").toString("base64"));
    return;
  }
  const officeRole = kind === "hr" || kind === "transport" || kind === "economy" ? kind : null;
  if ((action !== "set" && action !== "remove")
    || (kind !== "client" && kind !== "driver" && kind !== "worker" && !officeRole) || !input) {
    throw new Error("Использование: set|remove client|driver|worker|hr|transport|economy логин [почта]. Для set передайте пароль через stdin.");
  }
  const key = normalizeLogin(kind === "client" ? "client" : "worker", input);
  if (!key) throw new Error("Проверьте телефон, табельный номер или служебный логин.");
  if (email && (kind === "client" || action !== "set" || !validEmail(email))) {
    throw new Error("Проверьте почту сотрудника.");
  }

  const db = new Pool(databaseConfig);
  const source = kind === "driver" ? "drivers" : "workers";

  try {
    if (action === "remove") {
      let result;
      if (kind === "client") {
        result = await db.query("DELETE FROM logistics_auth.client_accounts WHERE phone = $1", [key]);
      } else if (officeRole) {
        result = await db.query(
          "DELETE FROM logistics_auth.staff_accounts WHERE source_table = 'office' AND personnel_number = $1 AND office_role = $2",
          [key, officeRole],
        );
      } else {
        result = await db.query(
          "DELETE FROM logistics_auth.staff_accounts WHERE source_table = $1 AND personnel_number = $2",
          [source, key],
        );
      }
      console.log(result.rowCount === 0 ? "Учётная запись отсутствует." : "Учётная запись удалена на ЦО.");
      return;
    }

    const hash = await hashPassword(await readPassword());
    if (kind === "client") {
      const result = await db.query(`
        INSERT INTO logistics_auth.client_accounts (client_id, phone, password_hash)
        SELECT client_id, phone, $2 FROM logistics.clients WHERE phone = $1
        ON CONFLICT (client_id) DO UPDATE
        SET phone = EXCLUDED.phone, password_hash = EXCLUDED.password_hash`, [key, hash]);
      if (!result.rowCount) throw new Error("Карточки с таким телефоном пока нет в базе ЦО.");
    } else if (officeRole) {
      await db.query(
        "INSERT INTO logistics_auth.staff_accounts AS account (source_table, personnel_number, email, password_hash, office_role) " +
        "VALUES ('office', $1, $2, $3, $4) ON CONFLICT (source_table, personnel_number) DO UPDATE " +
        "SET email = COALESCE(EXCLUDED.email, account.email), password_hash = EXCLUDED.password_hash, office_role = EXCLUDED.office_role",
        [key, email ?? null, hash, officeRole],
      );
    } else {
      await db.query(`
        INSERT INTO logistics_auth.staff_accounts (source_table, personnel_number, email, password_hash)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (source_table, personnel_number) DO UPDATE
        SET email = COALESCE(EXCLUDED.email, staff_accounts.email),
            password_hash = EXCLUDED.password_hash`, [source, key, email ?? null, hash]);
    }
    console.log("Учётная запись сохранена на ЦО.");
  } finally {
    await db.end();
  }
}

run().catch((error: {code?: string; message: string}) => {
  const messages: Record<string, string> = {
    "23503": "Карточки с таким табельным номером нет в базе ЦО.",
    "23505": "Телефон уже связан с другой учётной записью. Проверьте карточки в базе ЦО.",
    "42P01": "Таблицы входа не найдены. Сначала запустите настройку кабинетов.",
  };
  console.error(error.code ? (messages[error.code] ?? "Ошибка записи на ЦО (" + error.code + ").") : error.message);
  process.exitCode = 1;
});
