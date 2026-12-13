import {useEffect, useRef, useState, type FormEvent, type ReactNode} from "react";
import type {Choice} from "../staff-protocol.js";

export type Action = (operation: string, data: object) => Promise<void>;
type Value = string | boolean | string[];
export type Values = Record<string, Value>;

export interface Field {
  name: string;
  label: string;
  type?: "text" | "tel" | "email" | "number" | "date" | "datetime-local" | "textarea" | "select" | "checkbox" | "checklist";
  choices?: Choice[];
  required?: boolean;
  readOnly?: boolean;
  maxLength?: number;
  hint?: string;
  emptyMessage?: string;
}

export interface FormSpec {
  title: string;
  summary?: string;
  submit?: string;
  fields: Field[] | ((values: Values) => Field[]);
  initial?: Values;
  save(values: Values): Promise<void>;
}

export function value(values: Values, field: string): string {
  const current = values[field];
  return typeof current === "string" ? current : "";
}

export function option(id: string | number, name: string | number | null): Choice {
  return {id: String(id), name: String(name ?? id)};
}

export function matches(query: string, ...cells: (string | number | null)[]) {
  const text = query.trim().toLocaleLowerCase("ru");
  return cells.some(cell => String(cell ?? "").toLocaleLowerCase("ru").includes(text));
}

export function staffTime(time: string | null) {
  return time ? time.slice(0, 16).replace("T", " ") : "—";
}

export function fullName(row: Record<string, string | number | null>) {
  return [row.surname, row.first_name, row.patronymic].filter(Boolean).join(" ");
}

export function StaffTabs({choices, selected, onChange}: {
  choices: Choice[]; selected: string; onChange(id: string): void;
}) {
  return <div className="staff-tabs" role="group" aria-label="Раздел кабинета">
    {choices.map(choice => <button key={choice.id} type="button" aria-pressed={selected === choice.id}
      onClick={() => onChange(choice.id)}>{choice.name}</button>)}
  </div>;
}

export function WorkTable({columns, rows}: {columns: string[]; rows: ReactNode[][]}) {
  return <div className="table-scroll">
    <table className="operations-table">
      <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell ?? "—"}</td>)}</tr>)}</tbody>
    </table>
    {!rows.length && <p className="empty">Записей пока нет.</p>}
  </div>;
}

export function Find({query, setQuery, label}: {query: string; setQuery(s: string): void; label: string}) {
  return <label className="work-search"><span>{label}</span>
    <input type="search" value={query} onChange={e => setQuery(e.target.value)} />
  </label>;
}

function FieldInput({field, values, change}: {
  field: Field; values: Values; change(value: Value): void;
}) {
  const chosen = values[field.name];
  const scalar = typeof chosen === "string" ? chosen : "";
  if (field.type === "checkbox") {
    return <label className="work-check"><input type="checkbox" checked={chosen === true}
      required={field.required} onChange={e => change(e.target.checked)} />{field.label}</label>;
  }
  if (field.type === "checklist") {
    const selected = Array.isArray(chosen) ? chosen : [];
    return <fieldset className="work-checklist">
      <legend>{field.label}</legend>
      {field.hint && <p className="work-checklist-hint">{field.hint}</p>}
      {field.choices?.length
        ? <div className="work-checklist-items">
          {field.choices.map(choice => <label className="work-check" key={choice.id}>
            <input type="checkbox" checked={selected.includes(choice.id)}
              onChange={e => change(e.target.checked ? [...selected, choice.id] : selected.filter(id => id !== choice.id))} />
            {choice.name}
          </label>)}
        </div>
        : <p className="muted">{field.emptyMessage}</p>}
    </fieldset>;
  }
  return <label className="work-field">
    <span>{field.label}</span>
    {field.type === "select"
      ? <select value={field.choices?.some(choice => choice.id === scalar) ? scalar : ""}
          required={field.required ?? true} disabled={field.readOnly} onChange={e => change(e.target.value)}>
          <option value="">Выберите…</option>
          {field.choices?.map(choice => <option value={choice.id} key={choice.id}>{choice.name}</option>)}
        </select>
      : field.type === "textarea"
        ? <textarea rows={3} value={scalar} readOnly={field.readOnly} required={field.required ?? true}
            maxLength={field.maxLength} onChange={e => change(e.target.value)} />
        : <input type={field.type ?? "text"} value={scalar} readOnly={field.readOnly} required={field.required ?? true}
            maxLength={field.maxLength} step={field.type === "number" ? "any" : undefined}
            onChange={e => change(e.target.value)} />}
    {field.hint && <small>{field.hint}</small>}
  </label>;
}

export function WorkDialog({spec, close}: {spec: FormSpec; close(): void}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState<Values>(spec.initial ?? {});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const fields = typeof spec.fields === "function" ? spec.fields(values) : spec.fields;

  useEffect(() => {
    const node = modal.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const payload: Values = {};
    for (const field of fields) {
      const current = values[field.name];
      if (field.type === "checklist") {
        payload[field.name] = field.choices?.filter(choice => Array.isArray(current) && current.includes(choice.id))
          .map(choice => choice.id) ?? [];
      } else if (field.type === "checkbox") {
        payload[field.name] = current === true;
      } else {
        payload[field.name] = typeof current === "string" ? current.trim() : "";
      }
    }
    setSaving(true);
    setError("");
    try {
      await spec.save(payload);
      close();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Операция завершилась ошибкой.");
    } finally {
      setSaving(false);
    }
  }

  return <dialog ref={modal} className="account-dialog work-dialog" aria-labelledby="work-form-title"
    onCancel={event => { event.preventDefault(); if (!saving) close(); }}>
    <h2 id="work-form-title">{spec.title}</h2>
    {spec.summary && <p className="work-form-summary">{spec.summary}</p>}
    <form onSubmit={submit}>
      <fieldset className="work-fields" disabled={saving}>
        {fields.map(field => <FieldInput key={field.name} field={field} values={values}
          change={current => setValues(old => ({...old, [field.name]: current}))} />)}
      </fieldset>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="account-actions">
        <button type="button" className="secondary" disabled={saving} onClick={close}>Отмена</button>
        <button type="submit" className="primary" disabled={saving}>{saving ? "Сохраняем…" : spec.submit ?? "Сохранить"}</button>
      </div>
    </form>
  </dialog>;
}
