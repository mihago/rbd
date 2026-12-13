import type {Cell, DataTable} from "../staff-protocol.js";

export type TableFormat = "csv" | "xlsx";

function exportCell(value: Cell, numeric: boolean): Cell {
  if (!numeric || typeof value !== "string" || !/^-?\d+(\.\d+)?$/.test(value)) return value;
  const number = Number(value);
  // Excel retains 15 significant decimal digits. Keep larger values as text.
  const digits = value.replace(/[-.]/g, "").replace(/^0+|0+$/g, "").length;
  return Number.isFinite(number) && digits <= 15 ? number : value;
}

function csvCell(value: Cell) {
  if (typeof value === "number") return String(value).replace(".", ",");
  const text = value ?? "";
  // Spreadsheet programs can interpret an imported text value as a formula.
  const safe = /^[\s\uFEFF]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|^[\t\r\n]/u.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function saveBlob(blob: Blob, fileName: string) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportRows(table: DataTable) {
  return table.rows.map(row => row.map((value, index) => exportCell(value, table.numericColumns[index])));
}

function excelSheet(table: DataTable, sheet: string) {
  const rows = exportRows(table);
  const header = table.columns.map(value => ({value, fontWeight: "bold" as const, backgroundColor: "#eef2f7"}));
  const columns = table.columns.map((heading, index) => ({
    width: Math.min(48, 3 + rows.reduce((width, row) => Math.max(width, String(row[index] ?? "").length), heading.length)),
  }));
  return {data: [header, ...rows], sheet, columns, stickyRowsCount: 1};
}

async function saveWorkbook(sheets: ReturnType<typeof excelSheet>[], fileName: string) {
  const {default: writeExcelFile} = await import("write-excel-file/browser");
  const workbook = await writeExcelFile(sheets).toBlob();
  saveBlob(workbook, fileName);
}

export async function downloadTable(table: DataTable, format: TableFormat) {
  const fileName = table.title + "." + format;
  if (format === "xlsx") {
    await saveWorkbook([excelSheet(table, "Отчёт")], fileName);
    return;
  }

  const csv = [table.columns, ...exportRows(table)].map(row => row.map(csvCell).join(";")).join("\r\n");
  saveBlob(new Blob(["\uFEFF", csv, "\r\n"], {type: "text/csv;charset=utf-8"}), fileName);
}

export function downloadAllTables(tables: DataTable[]) {
  return saveWorkbook(tables.map(table => excelSheet(table, table.title)), "Все таблицы ЦО.xlsx");
}
