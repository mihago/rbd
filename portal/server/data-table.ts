import {types, type Pool, type PoolClient, type QueryArrayResult} from "pg";
import type {Cell, DataTable} from "../staff-protocol.js";

const numericTypes = new Set<number>([
  types.builtins.INT2, types.builtins.INT4, types.builtins.INT8, types.builtins.NUMERIC,
  types.builtins.FLOAT4, types.builtins.FLOAT8,
]);

export function tableFromRows(
  title: string, {fields, rows}: QueryArrayResult<Cell[]>, columns = fields.map(field => field.name),
): DataTable {
  return {title, columns, numericColumns: fields.map(field => numericTypes.has(field.dataTypeID)), rows};
}

export async function readSnapshot<T>(db: Pool, read: (connection: PoolClient) => Promise<T>) {
  const connection = await db.connect();
  try {
    await connection.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = await read(connection);
    await connection.query("COMMIT");
    return result;
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
}
