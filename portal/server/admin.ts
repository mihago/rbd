import {Pool} from "pg";
import type {Cabinet, StaffAccount, StaffSource} from "../protocol.js";

export function getAdminAccess(node: string) {
  const login = process.env.PORTAL_ADMIN_LOGIN;
  const passwordHash = process.env.PORTAL_ADMIN_PASSWORD_HASH;
  const dbPassword = process.env.PORTAL_ADMIN_DB_PASSWORD;
  if (node !== "office" || !login || !passwordHash || !dbPassword) return null;
  const db = new Pool({
    user: "logistics_portal_admin",
    password: dbPassword,
    connectionTimeoutMillis: 4000,
    max: 4,
  });
  db.on("error", () => console.error("Потеряно соединение с БД администратора."));
  return {login, passwordHash, db};
}

export async function readStaff(db: Pool): Promise<Extract<Cabinet, {role: "admin"}>> {
  const {rows} = await db.query<StaffAccount>(`
    SELECT source_table AS "sourceTable", personnel_number AS "personnelNumber",
           name, point, email, has_account AS "hasAccount"
    FROM logistics_auth.list_staff_accounts()`);
  return {role: "admin", staff: rows};
}

export async function createStaffAccount(
  db: Pool, source: StaffSource, number: string, email: string | null, hash: string,
): Promise<boolean> {
  const {rows: [row]} = await db.query<{created: boolean}>(
    "SELECT logistics_auth.create_staff_account($1, $2, $3, $4) AS created",
    [source, number, email, hash],
  );
  return row.created;
}
