import {useEffect, useState, type FormEvent} from "react";
import type {Choice, DataTable, ReportsData} from "../staff-protocol.js";
import {downloadAllTables, downloadTable, type TableFormat} from "./table-export.js";
import {option, StaffTabs, WorkTable} from "./work-ui.js";

type FilterReports = (from: string, to: string) => Promise<ReportsData>;
type LoadTable = (id: string, signal: AbortSignal) => Promise<DataTable>;

const sections = [option("reports", "Отчёты"), option("tables", "Таблицы")];

function TableDownloads({table, disabled = false}: {table: DataTable; disabled?: boolean}) {
  const [exporting, setExporting] = useState<TableFormat | null>(null);
  const [error, setError] = useState("");

  async function save(format: TableFormat) {
    setError("");
    setExporting(format);
    try {
      await downloadTable(table, format);
    } catch {
      setError("Не удалось скачать таблицу. Попробуйте ещё раз.");
    } finally {
      setExporting(null);
    }
  }

  return <div className="work-actions">
    <button type="button" className="secondary" disabled={disabled || exporting !== null} onClick={() => save("csv")}>
      Скачать CSV
    </button>
    <button type="button" className="secondary" disabled={disabled || exporting !== null} onClick={() => save("xlsx")}>
      {exporting === "xlsx" ? "Готовим Excel…" : "Скачать Excel"}
    </button>
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}

function ReportSection({data, filter}: {data: ReportsData; filter: FilterReports}) {
  const [result, setResult] = useState(data);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const report = result.reports[selected];

  async function applyPeriod(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      setResult(await filter(from, to));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Отчёт сейчас недоступен.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <form className="work-toolbar report-filter" onSubmit={applyPeriod}>
      <label className="work-field"><span>Период с</span><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
      <label className="work-field"><span>По</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
      <button className="primary" type="submit" disabled={busy}>{busy ? "Загружаем…" : "Сформировать"}</button>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    {result.exchange.length > 0 && <div className="report-exchange">
      <span>Последние сообщения подписок</span>
      {result.exchange.map(item => <span key={item.source}><strong>{item.source}</strong> {item.received ?? "—"}</span>)}
    </div>}
    <section className="panel work-panel">
      <div className="work-panel-header">
        <label className="work-field"><span>Отчёт</span>
          <select value={selected} onChange={event => setSelected(Number(event.target.value))}>
            {result.reports.map((item, index) => <option key={item.title} value={index}>{item.title}</option>)}
          </select>
        </label>
        {report && <TableDownloads key={report.title} table={report} disabled={busy} />}
      </div>
      {report && <WorkTable columns={report.columns} rows={report.rows} />}
    </section>
  </>;
}

function TableSection({tables, loadTable}: {tables: Choice[]; loadTable: LoadTable}) {
  const [selected, setSelected] = useState(tables[0]?.id ?? "");
  const [table, setTable] = useState<DataTable | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    loadTable(selected, controller.signal).then(result => {
      if (!controller.signal.aborted) setTable(result);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Таблица сейчас недоступна.");
    });
    return () => controller.abort();
  }, [selected, loadTable]);

  return <section className="panel work-panel">
    <div className="work-panel-header">
      <label className="work-field"><span>Таблица</span>
        <select value={selected} onChange={event => {
          setTable(null);
          setError("");
          setSelected(event.target.value);
        }}>
          {tables.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {table && <TableDownloads table={table} />}
    </div>
    {error && <p className="empty form-error" role="alert">{error}</p>}
    {table && <WorkTable columns={table.columns} rows={table.rows} />}
    {!table && !error && <p className="empty" role="status">
      {selected ? "Загружаем таблицу…" : "Таблицы недоступны."}
    </p>}
  </section>;
}

export function EconomyCabinet({data, tables, filter, loadTable, loadAllTables}: {
  data: ReportsData; tables: Choice[]; filter: FilterReports; loadTable: LoadTable; loadAllTables(): Promise<DataTable[]>;
}) {
  const [section, setSection] = useState("reports");
  const [exportingAll, setExportingAll] = useState(false);
  const [exportError, setExportError] = useState("");

  async function exportAll() {
    setExportError("");
    setExportingAll(true);
    try {
      await downloadAllTables(await loadAllTables());
    } catch {
      setExportError("Не удалось скачать все таблицы. Попробуйте ещё раз.");
    } finally {
      setExportingAll(false);
    }
  }

  return <>
    <div className="work-toolbar">
      <StaffTabs choices={sections} selected={section} onChange={setSection} />
      {section === "tables" && <button type="button" className="primary" disabled={exportingAll} onClick={exportAll}>
        {exportingAll ? "Готовим файл Excel…" : "Скачать все таблицы в Excel"}
      </button>}
    </div>
    {section === "tables" && exportError && <p className="form-error" role="alert">{exportError}</p>}
    <div hidden={section !== "reports"}><ReportSection data={data} filter={filter} /></div>
    {section === "tables" && <TableSection tables={tables} loadTable={loadTable} />}
  </>;
}
