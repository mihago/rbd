import {readFile} from "node:fs/promises";
import {setTimeout} from "node:timers/promises";
import {Pool, type PoolClient, type PoolConfig} from "pg";
import {hashPassword, normalizeAdminLogin, normalizeLogin, validPassword} from "./credentials.js";

const points = ["moscow", "tver"] as const;
const roles = ["admin", "client", "driver", "point", "hr", "transport", "economy"] as const;
type Point = typeof points[number];
type DemoRole = typeof roles[number];
type DemoLogin = {node: "office" | Point; role: DemoRole; login: string; password: string};
type SavedPointLogin = Pick<DemoLogin, "node" | "login"> & {passwordHash: string};

const insertClient = `
  INSERT INTO logistics_auth.client_accounts (client_id, phone, password_hash)
  VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`;
const insertStaff = `
  INSERT INTO logistics_auth.staff_accounts (source_table, personnel_number, office_role, password_hash)
  VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`;

export async function readDemoLogins(): Promise<DemoLogin[]> {
  const file = new URL("../../demo-accounts.json", import.meta.url);
  const input: unknown = JSON.parse(await readFile(file, "utf8"));
  if (!Array.isArray(input)) throw new Error("Передайте массив учебных учёток.");
  return input.map((value, index) => {
    const entry = value as Partial<DemoLogin> | null;
    const error = `Проверьте роль, узел, логин и пароль учебной учётки № ${index + 1}.`;
    if (!entry || !entry.role || !roles.includes(entry.role) || !entry.node || !validPassword(entry.password)) {
      throw new Error(error);
    }
    const {node, role, password} = entry;
    if (typeof entry.login !== "string") throw new Error(error);
    const login = role === "admin"
      ? normalizeAdminLogin(entry.login)
      : normalizeLogin(role === "client" ? "client" : "worker", entry.login);
    if (!login || (role === "point" ? !points.includes(node as Point) : node !== "office")) {
      throw new Error(error);
    }
    return {node, role, login, password};
  });
}

async function savePasswordHash(
  db: PoolClient, password: string, existingHash: string | null,
  insert: string, values: (string | null)[],
): Promise<string | null> {
  if (existingHash !== null) return existingHash;
  const passwordHash = await hashPassword(password);
  const result = await db.query(insert, [...values, passwordHash]);
  return result.rowCount ? passwordHash : null;
}

async function saveDemoAccounts(db: PoolClient, accounts: DemoLogin[]): Promise<SavedPointLogin[]> {
  const logins: SavedPointLogin[] = [];
  for (const {node, role, login, password} of accounts) {
    if (role === "admin") continue;
    if (role === "client") {
      const {rows: [client]} = await db.query<{id: string; password_hash: string | null}>(`
        SELECT c.client_id AS id, a.password_hash
        FROM logistics.clients AS c
        LEFT JOIN logistics_auth.client_accounts AS a ON a.client_id = c.client_id AND a.phone = c.phone
        WHERE c.phone = $1`, [login]);
      if (!client) continue;
      await savePasswordHash(db, password, client.password_hash, insertClient, [client.id, login]);
      continue;
    }

    if (role === "driver") {
      const driver = await db.query("SELECT 1 FROM logistics.drivers WHERE driver_code = $1", [login]);
      if (!driver.rowCount) continue;
    }
    if (role === "point") {
      const pointId = node === "moscow" ? 1 : 2;
      const worker = await db.query("SELECT 1 FROM logistics.workers WHERE worker_code = $1 AND point_id = $2", [login, pointId]);
      if (!worker.rowCount) continue;
    }

    const source = role === "driver" ? "drivers" : role === "point" ? "workers" : "office";
    const officeRole = role === "driver" || role === "point" ? null : role;
    const {rows: [existing]} = await db.query<{password_hash: string}>(`
      SELECT password_hash FROM logistics_auth.staff_accounts
      WHERE source_table = $1 AND personnel_number = $2 AND office_role IS NOT DISTINCT FROM $3`,
      [source, login, officeRole]);
    const hash = await savePasswordHash(db, password, existing?.password_hash ?? null, insertStaff, [source, login, officeRole]);
    if (role === "point" && hash) logins.push({node, login, passwordHash: hash});
  }
  return logins;
}

async function waitForPointAccounts(config: PoolConfig, node: Point, logins: SavedPointLogin[]): Promise<void> {
  const accounts = logins.filter(account => account.node === node);
  if (!accounts.length) return;
  const numbers = accounts.map(account => account.login);
  const hashes = accounts.map(account => account.passwordHash);
  const db = new Pool({...config, host: node});
  try {
    for (let attempt = 0; attempt < 60; attempt++) {
      const {rowCount} = await db.query(`
        SELECT 1 FROM logistics_auth.staff_accounts
        JOIN unnest($1::TEXT[], $2::TEXT[]) AS expected(personnel_number, password_hash)
          USING (personnel_number, password_hash)
        WHERE source_table = 'workers'`, [numbers, hashes]);
      if (rowCount === accounts.length) return;
      await setTimeout(1000);
    }
    throw new Error(`Учётная запись сотрудника ещё не поступила на узел ${node}.`);
  } finally {
    await db.end();
  }
}

export async function seedDemoAccounts(config: PoolConfig): Promise<void> {
  const accounts = await readDemoLogins();
  const pool = new Pool(config);
  let logins: SavedPointLogin[];
  try {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      logins = await saveDemoAccounts(db, accounts);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  } finally {
    await pool.end();
  }
  await Promise.all(points.map(node => waitForPointAccounts(config, node, logins)));
}
