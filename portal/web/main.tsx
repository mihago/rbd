import {useEffect, useState, type FormEvent, type ReactNode} from "react";
import {createRoot} from "react-dom/client";
import type {Cabinet, LoginRole, NodeInfo, Order, Point, Role, StaffAccount, Trip} from "../protocol.js";
import type {DataTable, ReportsData} from "../staff-protocol.js";
import {StaffCabinet} from "./admin.js";
import {EconomyCabinet} from "./economy.js";
import {HrCabinet, TransportCabinet} from "./offices.js";
import {PointCabinet} from "./point.js";
import "./styles.css";
import "./work.css";

type View =
  | {name: "loading"}
  | {name: "login"}
  | {name: "error"; message: string}
  | {name: "cabinet"; content: Cabinet};

class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch("/api/" + path, init);
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new RequestError(response.status, data?.error ?? "Запрос не удалось выполнить.");
  }
  return data as T;
}

function errorMessage(error: unknown) {
  return error instanceof RequestError ? error.message : "Локальный сервер недоступен. Попробуйте ещё раз.";
}

const dateTime = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  timeZone: "UTC",
});
const calendarDate = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});
const numberFormat = new Intl.NumberFormat("ru-RU");

function loadEconomyTable(id: string, signal: AbortSignal) {
  return request<DataTable>("staff/tables/" + encodeURIComponent(id), {signal});
}

function loadAllEconomyTables() {
  return request<DataTable[]>("staff/tables");
}

function formatTime(value: string | null) {
  // В БД TIMESTAMP хранит местное время Москвы. UTC сохраняет эти часы при показе в браузере.
  return value ? dateTime.format(new Date(value + "Z")) : "—";
}

function Fact({label, children}: {label: string; children: ReactNode}) {
  return <div className="fact"><dt>{label}</dt><dd>{children}</dd></div>;
}

function Status({label, tone = "neutral"}: {label: string; tone?: string}) {
  return <span className={"status status-" + tone}>{label}</span>;
}

function OrderStatus({order}: {order: Order}) {
  const event = order.history[0];
  const tone = event?.code === "DELIVERED" ? "complete"
    : event?.code === "READY_FOR_PICKUP" ? "ready"
    : event?.code === "IN_TRANSIT" ? "moving" : "neutral";
  return <Status label={event?.label ?? "Нет записи статуса"} tone={tone} />;
}

function TripStatus({trip}: {trip: Trip}) {
  if (trip.arrived) return <Status label="Прибыл" tone="complete" />;
  if (trip.departed) return <Status label="В пути" tone="moving" />;
  return <Status label="Запланирован" />;
}

function Login({onLogin, node}: {
  onLogin: (role: LoginRole, login: string, password: string) => Promise<void>;
  node: NodeInfo;
}) {
  const [selectedRole, setSelectedRole] = useState<LoginRole>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const {adminAvailable, staffAvailable, personalCabinetsAvailable} = node;
  const roles: LoginRole[] = personalCabinetsAvailable ? ["client", "driver"] : [];
  if (staffAvailable) roles.push("staff");
  if (adminAvailable) roles.push("admin");
  const role = selectedRole && roles.includes(selectedRole) ? selectedRole : roles[0];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!role) return;
    const values = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      await onLogin(role, String(values.get("login") ?? ""), String(values.get("password") ?? ""));
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function pickRole(next: LoginRole) {
    setSelectedRole(next);
    setError("");
  }

  return (
    <main className="login-layout">
      <section className="login-card" aria-labelledby="login-title">
        <h1 id="login-title">{personalCabinetsAvailable ? "Вход в кабинет" : "Вход сотрудников ПВЗ"}</h1>
        {roles.length > 1 && <div className={"role-choice" + (adminAvailable ? " role-choice-admin" : "") + (staffAvailable ? " role-choice-staff" : "")}
          role="group" aria-label="Тип кабинета">
          {roles.map(option => <button key={option} type="button" aria-pressed={role === option} disabled={busy}
            onClick={() => pickRole(option)}>{loginTitles[option]}</button>)}
        </div>}
        {role ? <form key={role} onSubmit={submit}>
          <label htmlFor="login">{role === "staff" && !personalCabinetsAvailable ? "Табельный номер" : loginLabels[role]}</label>
          <input id="login" name="login" type={role === "client" ? "tel" : "text"}
            placeholder={role === "client" ? "+7" : undefined}
            autoComplete="username" autoCapitalize="none" required maxLength={role === "admin" ? 64 : 40} />
          <label htmlFor="password">Пароль</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary" type="submit" disabled={busy}>{busy ? "Входим…" : "Войти"}</button>
        </form> : <p role="status">Вход сотрудников ПВЗ временно недоступен.</p>}
        {!personalCabinetsAvailable && <p className="login-note">
          Клиенты и водители входят через <a href="http://127.0.0.1:18080/">центральный офис</a>.
        </p>}
      </section>
    </main>
  );
}

const loginTitles: Record<LoginRole, string> = {
  client: "Клиент", driver: "Водитель", staff: "Сотрудник", admin: "Администратор",
};
const loginLabels = {
  client: "Номер телефона", driver: "Табельный номер", admin: "Логин администратора",
  staff: "Табельный номер или служебный логин",
};
const cabinetTitles: Record<Cabinet["role"], string> = {
  client: "Мои заказы", driver: "Мои рейсы", admin: "Учётные записи", point: "Рабочее место пункта",
  hr: "Отдел кадров", transport: "Транспортный отдел", economy: "Экономический отдел",
};

function Profile({cabinet}: {cabinet: Extract<Cabinet, {role: Role}>}) {
  return (
    <details className="profile">
      <summary>
        <span className="profile-name">{cabinet.profile.name}</span>
        <span className="profile-link">Профиль</span>
      </summary>
      <dl className="profile-fields">
        <Fact label="Телефон">{cabinet.profile.phone}</Fact>
        {cabinet.role === "client"
          ? <Fact label="Электронная почта">{cabinet.profile.email ?? "—"}</Fact>
          : <>
              <Fact label="Табельный номер">{cabinet.profile.driverCode}</Fact>
              <Fact label="Водительское удостоверение">{cabinet.profile.license}</Fact>
              <Fact label="Действует до">{calendarDate.format(new Date(cabinet.profile.licenseUntil + "T00:00:00Z"))}</Fact>
            </>}
      </dl>
    </details>
  );
}

function orderDirection(order: Order) {
  if (order.sent && order.received) return "Отправитель и получатель";
  return order.sent ? "Отправляю" : "Получаю";
}

function OrderCabinet({orders}: {orders: Order[]}) {
  const [selected, select] = useState<string>();
  const order = orders.find(item => item.trackNumber === selected) ?? orders[0];
  if (!order) return <p className="empty panel">В базе ЦО пока нет ваших заказов.</p>;

  return (
    <div className="dashboard-grid">
      <section className="panel" aria-labelledby="orders-heading">
        <div className="panel-heading"><h2 id="orders-heading">Отправления</h2><span className="count">{orders.length}</span></div>
        <ul className="record-list">
          {orders.map(item => (
            <li key={item.trackNumber}>
              <button type="button" className="record" aria-pressed={item.trackNumber === order.trackNumber}
                onClick={() => select(item.trackNumber)}>
                <span className="record-primary"><strong>{item.trackNumber}</strong><OrderStatus order={item} /></span>
                <span className="record-route">{item.origin ?? "—"} <span className="route-divider">/</span> {item.destination ?? "—"}</span>
                <span className="record-meta">{orderDirection(item)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <article className="panel detail" aria-labelledby="order-heading">
        <header className="detail-heading">
          <div><p className="field-label">Трек-номер</p><h2 id="order-heading">{order.trackNumber}</h2></div>
          <div className="order-status-detail">
            <p className="field-label">Последний статус</p>
            <OrderStatus order={order} />
          </div>
        </header>
        <dl className="facts">
          <Fact label="Пункт отправления">{order.origin ?? "—"}</Fact>
          <Fact label="Пункт назначения">{order.destination ?? "—"}</Fact>
          <Fact label="Принят">{formatTime(order.createdAt)}</Fact>
          <Fact label="Местонахождение">{order.location ?? "Сведения пока недоступны"}</Fact>
        </dl>
        <section className="detail-section" aria-labelledby="history-heading">
          <h3 id="history-heading">История статусов</h3>
          {order.history.length > 0
            ? <ol className="history">
                {order.history.map((event, index) => (
                  <li key={event.at + "-" + index}>
                    <div><strong>{event.label}</strong><span>{event.point ?? "Пункт не указан"}</span></div>
                    <time dateTime={event.at}>{formatTime(event.at)}</time>
                  </li>
                ))}
              </ol>
            : <p className="muted">В базе ЦО пока нет событий по этому заказу.</p>}
        </section>
      </article>
    </div>
  );
}

function PointCard({point, label}: {point: Point | null; label: string}) {
  return (
    <div className="point-card">
      <p className="field-label">{label}</p>
      {point
        ? <><strong>{point.name}</strong><span>{point.address}</span><a href={"tel:" + point.phone}>{point.phone}</a></>
        : <span className="muted">Данные пункта пока недоступны</span>}
    </div>
  );
}

function DriverCabinet({trips}: {trips: Trip[]}) {
  const [selected, select] = useState<string>();
  const trip = trips.find(item => item.number === selected) ?? trips[0];
  if (!trip) return <p className="empty panel">В базе ЦО пока нет назначенных вам рейсов.</p>;

  return (
    <div className="dashboard-grid">
      <section className="panel" aria-labelledby="trips-heading">
        <div className="panel-heading"><h2 id="trips-heading">Рейсы</h2><span className="count">{trips.length}</span></div>
        <ul className="record-list">
          {trips.map(item => (
            <li key={item.number}>
              <button type="button" className="record" aria-pressed={item.number === trip.number}
                onClick={() => select(item.number)}>
                <span className="record-primary"><strong>Рейс № {item.number}</strong><TripStatus trip={item} /></span>
                <span className="record-route">{item.route ?? "Маршрут пока недоступен"}</span>
                <span className="record-meta">{formatTime(item.planDepart)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <article className="panel detail" aria-labelledby="trip-heading">
        <header className="detail-heading">
          <div><h2 id="trip-heading">Рейс № {trip.number}</h2><p className="muted">{trip.route ?? "Маршрут пока недоступен"}</p></div>
          <TripStatus trip={trip} />
        </header>
        <section className="point-grid" aria-label="Пункты маршрута">
          <PointCard point={trip.origin} label="Пункт отправления" />
          <PointCard point={trip.destination} label="Пункт назначения" />
        </section>
        <dl className="facts">
          <Fact label="Автомобиль">{trip.regNumber ?? "—"}</Fact>
          <Fact label="Тип автомобиля">{trip.vehicleType ?? "—"}</Fact>
          <Fact label="Отправление по плану">{formatTime(trip.planDepart)}</Fact>
          <Fact label="Прибытие по плану">{formatTime(trip.planArrive)}</Fact>
          <Fact label="Фактическое отправление">{formatTime(trip.departed)}</Fact>
          <Fact label="Фактическое прибытие">{formatTime(trip.arrived)}</Fact>
        </dl>
        <section className="detail-section" aria-labelledby="cargo-heading">
          <h3 id="cargo-heading">Состав груза</h3>
          {trip.cargo.length
            ? <div className="table-scroll">
                <table>
                  <thead><tr><th scope="col">Трек-номер</th><th scope="col">Тип</th><th scope="col">Масса, кг</th><th scope="col">Габариты, см</th></tr></thead>
                  <tbody>{trip.cargo.map(item => (
                    <tr key={item.trackNumber}>
                      <td>{item.trackNumber}</td><td>{item.type}</td>
                      <td>{numberFormat.format(item.weight)}</td>
                      <td>{[item.length, item.width, item.height].map(value => numberFormat.format(value)).join(" × ")}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            : <p className="muted">В базе ЦО пока нет состава этого рейса.</p>}
        </section>
      </article>
    </div>
  );
}

function App() {
  const [node, setNode] = useState<NodeInfo>();
  const [view, setView] = useState<View>({name: "loading"});
  const [attempt, setAttempt] = useState(0);
  const [logoutError, setLogoutError] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [workMessage, setWorkMessage] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const cabinet = request<Cabinet>("cabinet", {signal}).catch(error => {
      if (error instanceof RequestError && error.status === 401) return null;
      throw error;
    });
    Promise.all([request<NodeInfo>("node", {signal}), cabinet])
      .then(([currentNode, content]) => {
        if (signal.aborted) return;
        setNode(currentNode);
        setView(content ? {name: "cabinet", content} : {name: "login"});
      })
      .catch(error => {
        if (!signal.aborted) setView({name: "error", message: errorMessage(error)});
      });
    return () => controller.abort();
  }, [attempt]);

  async function logIn(role: LoginRole, login: string, password: string) {
    await request<void>("login", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({role, login, password}),
    });
    setView({name: "cabinet", content: await request<Cabinet>("cabinet")});
  }

  async function refreshWork() {
    setRefreshing(true);
    setLogoutError("");
    try {
      setView({name: "cabinet", content: await request<Cabinet>("cabinet")});
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) setView({name: "login"});
      else setLogoutError(errorMessage(error));
    } finally {
      setRefreshing(false);
    }
  }

  async function act(operation: string, data: object) {
    setWorkMessage("");
    const {message} = await request<{message: string}>("staff/action", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({operation, data}),
    });
    setWorkMessage(message);
    await refreshWork();
  }

  function filterReports(from: string, to: string) {
    return request<ReportsData>("staff/reports?" + new URLSearchParams({from, to}));
  }

  async function createForStaff(account: StaffAccount, email: string, password: string) {
    try {
      return await request<{email: string | null}>("admin/staff", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({
          sourceTable: account.sourceTable, personnelNumber: account.personnelNumber, email, password,
        }),
      });
    } catch (error) {
      if (error instanceof RequestError && error.status === 409) {
        const fresh = await request<Cabinet>("cabinet");
        if (fresh.role === "admin") {
          const current = fresh.staff.find(row => row.sourceTable === account.sourceTable
            && row.personnelNumber === account.personnelNumber);
          if (current?.hasAccount) return {email: current.email};
        }
      }
      throw new Error(errorMessage(error));
    }
  }

  async function logOut() {
    setLogoutError("");
    setLeaving(true);
    try {
      await request<void>("logout", {method: "POST"});
      setWorkMessage("");
      setView({name: "login"});
    } catch (error) {
      setLogoutError(errorMessage(error));
    } finally {
      setLeaving(false);
    }
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand"><span className="brand-mark" aria-hidden="true" />Кабинет логистики</div>
          <div className="topbar-actions">
            <span className="node-label">{node?.name ?? "Локальный узел"}</span>
            {view.name === "cabinet" && <button type="button" className="logout" onClick={logOut} disabled={leaving}>Выйти</button>}
          </div>
        </div>
      </header>
      {view.name === "loading" && <main className="login-layout"><p role="status">Загружаем кабинет…</p></main>}
      {view.name === "login" && node && <Login onLogin={logIn} node={node} />}
      {view.name === "error" && (
        <main className="login-layout">
          <section className="login-card">
            <h1>Кабинет временно недоступен</h1>
            <p role="alert">{view.message}</p>
            <button className="primary" type="button" onClick={() => {
              setView({name: "loading"});
              setAttempt(value => value + 1);
            }}>Повторить</button>
          </section>
        </main>
      )}
      {view.name === "cabinet" && (
        <main className="workspace">
          <header className="workspace-heading">
            <div>
              <h1>{cabinetTitles[view.content.role]}</h1>
              {(view.content.role === "client" || view.content.role === "driver")
                && <p className="muted">Данные центрального офиса. Время по Москве.</p>}
              {view.content.role === "point" && <p className="muted">{view.content.data.name}</p>}
            </div>
            {(view.content.role === "client" || view.content.role === "driver") && <Profile cabinet={view.content} />}
            {(view.content.role === "point" || view.content.role === "hr" || view.content.role === "transport")
              && <button className="secondary" type="button" disabled={refreshing} onClick={refreshWork}>Обновить</button>}
          </header>
          {logoutError && <p className="form-error" role="alert">{logoutError}</p>}
          {workMessage && <p className="work-success" role="status">{workMessage}</p>}
          {view.content.role === "client" && <OrderCabinet orders={view.content.orders} />}
          {view.content.role === "driver" && <DriverCabinet trips={view.content.trips} />}
          {view.content.role === "admin" && <StaffCabinet initialStaff={view.content.staff} onCreate={createForStaff} />}
          {view.content.role === "point" && <PointCabinet data={view.content.data} act={act} />}
          {view.content.role === "hr" && <HrCabinet data={view.content.data} act={act} />}
          {view.content.role === "transport" && <TransportCabinet data={view.content.data} act={act} />}
          {view.content.role === "economy" && <EconomyCabinet data={view.content.data} tables={view.content.tables}
            filter={filterReports} loadTable={loadEconomyTable} loadAllTables={loadAllEconomyTables} />}
        </main>
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
