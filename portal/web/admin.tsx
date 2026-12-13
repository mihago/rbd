import {useEffect, useRef, useState, type FormEvent} from "react";
import type {StaffAccount, StaffSource} from "../protocol.js";
import {Find, matches} from "./work-ui.js";

type SaveAccount = (
  account: StaffAccount, email: string, password: string,
) => Promise<{email: string | null}>;

function AccountDialog({account, onSave, onDismiss}: {
  account: StaffAccount;
  onSave: SaveAccount;
  onDismiss: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await onSave(account, String(data.get("email") ?? ""), String(data.get("password") ?? ""));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось создать учётную запись.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="account-dialog" aria-labelledby="account-title" onCancel={event => {
      event.preventDefault();
      if (!saving) onDismiss();
    }}>
      <h2 id="account-title">Создать учётную запись</h2>
      <p className="account-person"><strong>{account.name}</strong><span>{account.personnelNumber}</span></p>
      <form className="account-form" onSubmit={submit}>
        <label htmlFor="staff-email">Электронная почта (необязательно)</label>
        <input id="staff-email" name="email" type="email" maxLength={254} />
        <label htmlFor="staff-password">Начальный пароль</label>
        <input id="staff-password" name="password" type="password" autoComplete="new-password"
          maxLength={256} required />
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="account-actions">
          <button type="button" className="secondary" disabled={saving} onClick={onDismiss}>Отмена</button>
          <button type="submit" className="primary" disabled={saving}>{saving ? "Сохраняем…" : "Создать"}</button>
        </div>
      </form>
    </dialog>
  );
}

export function StaffCabinet({initialStaff, onCreate}: {
  initialStaff: StaffAccount[];
  onCreate: SaveAccount;
}) {
  const [staff, setStaff] = useState(initialStaff);
  const [source, setSource] = useState<StaffSource>("workers");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<StaffAccount>();
  const rows = staff.filter(row => row.sourceTable === source
    && matches(search, row.name, row.personnelNumber));

  async function create(account: StaffAccount, email: string, password: string) {
    const created = await onCreate(account, email, password);
    setStaff(current => current.map(row =>
      row.sourceTable === account.sourceTable && row.personnelNumber === account.personnelNumber
        ? {...row, hasAccount: true, email: created.email}
        : row));
    setSelected(undefined);
    return created;
  }

  return (
    <section className="panel staff-panel" aria-label="Учётные записи работников">
      <div className="staff-toolbar">
        <div className="role-choice" role="group" aria-label="Тип работников">
          <button type="button" aria-pressed={source === "workers"} onClick={() => setSource("workers")}>Работники пунктов</button>
          <button type="button" aria-pressed={source === "drivers"} onClick={() => setSource("drivers")}>Водители</button>
        </div>
        <Find query={search} setQuery={setSearch} label="Поиск по ФИО или табельному номеру" />
      </div>

      <div className="table-scroll">
        <table className="staff-table">
          <thead>
            <tr>
              <th scope="col">ФИО</th>
              <th scope="col">Табельный номер</th>
              {source === "workers" && <th scope="col">Пункт</th>}
              <th scope="col">Почта</th>
              <th scope="col">Учётная запись</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.sourceTable + "-" + row.personnelNumber}>
                <td>{row.name}</td>
                <td>{row.personnelNumber}</td>
                {source === "workers" && <td>{row.point ?? "—"}</td>}
                <td>{row.email ?? "—"}</td>
                <td>{row.hasAccount
                  ? <span className="status status-complete">Пароль зашифрован</span>
                  : <button className="secondary" type="button" onClick={() => setSelected(row)}
                      aria-label={"Создать учётку для " + row.name}>Создать</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="empty">По этому запросу 0 записей.</p>}
      </div>
      {selected && <AccountDialog account={selected} onSave={create} onDismiss={() => setSelected(undefined)} />}
    </section>
  );
}
