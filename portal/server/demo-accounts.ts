import {createHmac} from "node:crypto";
import {setTimeout} from "node:timers/promises";
import {Pool, type PoolClient, type PoolConfig} from "pg";
import {checkPassword, hashPassword} from "./credentials.js";

const points = ["moscow", "tver"] as const;
const officeRoles = ["hr", "transport", "economy"] as const;
type Point = typeof points[number];
type OfficeRole = typeof officeRoles[number];
type DemoRole = "client" | "driver" | "point" | OfficeRole;
type DemoAccount = {node: "office" | Point; role: DemoRole; login: string};
type DemoLogin = DemoAccount & {password: string};
type SavedDemoLogin = DemoLogin & {passwordHash: string};

const insertClient = `
  INSERT INTO logistics_auth.client_accounts (client_id, phone, password_hash)
  VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`;
const insertStaff = `
  INSERT INTO logistics_auth.staff_accounts (source_table, personnel_number, office_role, password_hash)
  VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`;

async function saveDemoLogin(
  db: PoolClient, seed: string, account: DemoAccount, existingHash: string | null,
  insert: string, values: (string | null)[],
): Promise<SavedDemoLogin | null> {
  const password = createHmac("sha256", Buffer.from(seed, "hex"))
    .update(`${account.role}:${account.login}`).digest("base64url");
  if (existingHash !== null) {
    return (await checkPassword(password, existingHash)) ? {...account, password, passwordHash: existingHash} : null;
  }
  const passwordHash = await hashPassword(password);
  const result = await db.query(insert, [...values, passwordHash]);
  return result.rowCount ? {...account, password, passwordHash} : null;
}

async function saveDemoAccounts(db: PoolClient, seed: string): Promise<SavedDemoLogin[]> {
  const logins: SavedDemoLogin[] = [];
  // The t2 import uses IDs below 4 million. New customers use node-specific ranges.
  const {rows: clients} = await db.query<{id: string; login: string; password_hash: string | null}>(`
    SELECT c.client_id AS id, c.phone AS login, a.password_hash
    FROM logistics.clients AS c
    LEFT JOIN logistics_auth.client_accounts AS a ON a.client_id = c.client_id AND a.phone = c.phone
    WHERE c.client_id < 4000000 AND c.phone ~ '^[+][1-9][0-9]{7,14}$'
    ORDER BY c.client_id`);
  for (const {id, login, password_hash} of clients) {
    const saved = await saveDemoLogin(db, seed, {node: "office", role: "client", login}, password_hash, insertClient, [id, login]);
    if (saved) logins.push(saved);
  }

  const {rows: [driver]} = await db.query<{login: string}>(`
    SELECT driver_code AS login FROM logistics.trips
    GROUP BY driver_code ORDER BY count(*) DESC, driver_code LIMIT 1`);
  const {rows: workers} = await db.query<{point_id: "1" | "2"; login: string}>(`
    SELECT DISTINCT ON (point_id) point_id, worker_code AS login
    FROM logistics.workers WHERE point_id IN (1, 2) ORDER BY point_id, worker_id`);
  const staff: DemoAccount[] = officeRoles.map(role => ({node: "office", role, login: `demo-${role}`}));
  if (driver) staff.push({node: "office", role: "driver", login: driver.login});
  for (const worker of workers) {
    staff.push({node: worker.point_id === "1" ? "moscow" : "tver", role: "point", login: worker.login});
  }
  for (const account of staff) {
    const {role, login} = account;
    const source = role === "driver" ? "drivers" : role === "point" ? "workers" : "office";
    const officeRole = role === "driver" || role === "point" ? null : role;
    const {rows: [existing]} = await db.query<{password_hash: string}>(`
      SELECT password_hash FROM logistics_auth.staff_accounts
      WHERE source_table = $1 AND personnel_number = $2 AND office_role IS NOT DISTINCT FROM $3`,
      [source, login, officeRole]);
    const saved = await saveDemoLogin(db, seed, account, existing?.password_hash ?? null, insertStaff, [source, login, officeRole]);
    if (saved) logins.push(saved);
  }
  return logins;
}

async function waitForPointAccounts(config: PoolConfig, node: Point, logins: SavedDemoLogin[]): Promise<void> {
  const login = logins.find(account => account.node === node);
  if (!login) return;
  const db = new Pool({...config, host: node});
  try {
    for (let attempt = 0; attempt < 60; attempt++) {
      const {rowCount} = await db.query(`
        SELECT 1 FROM logistics_auth.staff_accounts
        WHERE source_table = 'workers' AND personnel_number = $1 AND password_hash = $2`,
        [login.login, login.passwordHash]);
      if (rowCount) return;
      await setTimeout(1000);
    }
    throw new Error(`Учётная запись сотрудника ещё не поступила на узел ${node}.`);
  } finally {
    await db.end();
  }
}

export async function seedDemoAccounts(config: PoolConfig, seed: string): Promise<DemoLogin[]> {
  const pool = new Pool(config);
  let logins: SavedDemoLogin[];
  try {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      logins = await saveDemoAccounts(db, seed);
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
  return logins.map(({node, role, login, password}) => ({node, role, login, password}));
}
