import {useState} from "react";
import type {
  HrData, PlannedTrip, ReferenceKind, Row, TransportData,
} from "../staff-protocol.js";
import {
  Find, fullName, matches, option, StaffTabs, staffTime, value, WorkDialog, WorkTable,
  type Action, type Field, type FormSpec, type Values,
} from "./work-ui.js";

const hrSections = [option("workers", "Работники пунктов"), option("drivers", "Водители")];
const names: Field[] = [
  {name: "surname", label: "Фамилия", required: false, maxLength: 60},
  {name: "first_name", label: "Имя", required: false, maxLength: 60},
  {name: "patronymic", label: "Отчество", required: false, maxLength: 60},
  {name: "phone", label: "Телефон", type: "tel", maxLength: 30},
];

function initialFields(fields: Field[], row?: Row): Values {
  return Object.fromEntries(fields.map(field => [field.name, String(row?.[field.name] ?? "")]));
}

export function HrCabinet({data, act}: {data: HrData; act: Action}) {
  const [section, setSection] = useState("workers");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<FormSpec>();
  const drivers = section === "drivers";
  const codeField = drivers ? "driver_code" : "worker_code";

  function edit(row?: Row) {
    const fields: Field[] = [{name: codeField, label: "Табельный номер", maxLength: 20, readOnly: !!row}, ...names];
    if (drivers) fields.push(
      {name: "license_no", label: "Водительское удостоверение", maxLength: 10},
      {name: "license_until", label: "Действует до", type: "date"},
    );
    else fields.push({name: "point_id", label: "Логистический пункт", type: "select", choices: data.points});
    const title = drivers ? (row ? "Изменить карточку водителя" : "Добавить водителя")
      : (row ? "Изменить карточку работника" : "Добавить работника");
    setForm({
      title, fields, initial: initialFields(fields, row),
      save: values => drivers
        ? act("saveDriver", {...values, editing: row?.driver_code ?? null})
        : act("saveWorker", {...values, worker_id: row?.worker_id ?? null}),
    });
  }

  const entries = drivers ? data.drivers : data.workers;
  return <>
    <div className="work-toolbar">
      <StaffTabs choices={hrSections} selected={section} onChange={next => {setSection(next); setSearch("");}} />
      <Find query={search} setQuery={setSearch} label="Поиск по ФИО, табельному номеру или телефону" />
    </div>
    <section className="panel work-panel">
      <div className="work-panel-header"><h2>{drivers ? "Водители" : "Работники пунктов"}</h2>
        <button type="button" className="primary" onClick={() => edit()}>{drivers ? "Добавить водителя" : "Добавить работника"}</button>
      </div>
      <WorkTable columns={["ФИО", "Табельный номер", "Телефон",
        ...(drivers ? ["Удостоверение", "Действует до"] : ["Пункт"]), "Действие"]}
        rows={entries.filter(row => matches(search, fullName(row), row[codeField], row.phone)).map(row => [
          fullName(row), row[codeField], row.phone,
          ...(drivers ? [row.license_no, row.license_until] : [row.point]),
          <button type="button" className="secondary" onClick={() => edit(row)}>Изменить</button>,
        ])} />
    </section>
    {form && <WorkDialog spec={form} close={() => setForm(undefined)} />}
  </>;
}
interface ReferenceForm {
  title: string;
  key: string;
  searchBy: string;
  remove?: boolean;
  fields: Field[];
}
const description: Field = {name: "description", label: "Описание", type: "textarea", required: false, maxLength: 500};
const code = (name: string, maxLength: number): Field => ({name, label: "Код", maxLength});
const name = (key: string, maxLength: number): Field => ({name: key, label: "Название", maxLength});

function references(data: TransportData): Record<ReferenceKind, ReferenceForm> {
  const points = data.references.points.map(row => option(String(row.point_id), row.point_name));
  return {
    points: {title: "Логистические пункты", key: "point_id", searchBy: "коду, названию, адресу или телефону", fields: [
      code("point_code", 12), name("point_name", 100), {name: "address", label: "Адрес", maxLength: 250},
      {name: "phone", label: "Телефон", type: "tel", maxLength: 30},
    ]},
    routes: {title: "Маршруты", key: "route_code", searchBy: "коду, названию, пунктам или расстоянию", fields: [
      code("route_code", 20), name("route_name", 100),
      {name: "start_point_id", label: "Откуда", type: "select", choices: points},
      {name: "end_point_id", label: "Куда", type: "select", choices: points},
      {name: "distance_km", label: "Расстояние, км", type: "number"},
    ]},
    vehicles: {title: "Автомобили", key: "vehicle_id", searchBy: "типу, госномеру, VIN, объёму или грузоподъёмности", fields: [
      {name: "vehicle_type", label: "Тип", type: "select",
        choices: data.references.vehicleTypes.map(row => option(String(row.type_name), row.type_name))},
      {name: "reg_number", label: "Госномер", maxLength: 15},
      {name: "vin", label: "VIN", maxLength: 17},
      {name: "load_kg", label: "Грузоподъёмность, кг", type: "number"},
      {name: "volume_m3", label: "Полезный объём, м³", type: "number"},
    ]},
    cargoTypes: {title: "Типы грузов", key: "type_code", remove: true,
      searchBy: "коду, названию или описанию",
      fields: [code("type_code", 30), name("type_name", 80), {...description, maxLength: 300}]},
    statuses: {title: "Статусы заказов", key: "status_code", remove: true,
      searchBy: "коду, названию или описанию",
      fields: [code("status_code", 30), name("status_name", 80), {...description, maxLength: 300}]},
    vehicleTypes: {title: "Типы автомобилей", key: "type_name", remove: true,
      searchBy: "названию или описанию",
      fields: [name("type_name", 80), {...description, maxLength: 300}]},
    zones: {title: "Зоны хранения", key: "zone_code", remove: true,
      searchBy: "коду, названию или описанию",
      fields: [code("zone_code", 15), name("zone_name", 100), description]},
  };
}

const transportSections = [option("trips", "Рейсы"), option("references", "Справочники")];

export function TransportCabinet({data, act}: {data: TransportData; act: Action}) {
  const [section, setSection] = useState("trips");
  const [kind, setKind] = useState<ReferenceKind>("vehicles");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<FormSpec>();
  const catalog = references(data);
  const table = catalog[kind];

  function edit(row?: Row) {
    const fields = table.fields.map(field =>
      field.name === table.key && row ? {...field, readOnly: true} : field);
    setForm({
      title: row ? "Изменить запись" : "Добавить запись", summary: table.title,
      fields, initial: initialFields(fields, row),
      save: values => act("saveReference", {kind, fields: values, editing: row ? String(row[table.key]) : null}),
    });
  }

  function remove(row: Row) {
    setForm({
      title: "Удалить запись", summary: table.title + " · " + String(row[table.key]),
      submit: "Удалить", fields: [],
      save: () => act("deleteReference", {kind, id: String(row[table.key])}),
    });
  }

  function plan(trip?: PlannedTrip) {
    const original = data.references.routes.find(route => route.route_code === trip?.route);
    const routes = original ? data.references.routes.filter(route => route.start_point_id === original.start_point_id)
      : data.references.routes;
    const reserved = new Set(data.trips.filter(row => row.id !== trip?.id && !row.depart).flatMap(row => row.orderIds));
    setForm({
      title: trip ? "Изменить план и состав" : "Запланировать рейс",
      summary: trip && "Рейс № " + trip.id,
      submit: "Сохранить план",
      initial: trip && {
        route: trip.route, vehicle: trip.vehicle, driver: trip.driver, worker: trip.worker,
        planDepart: trip.planDepart.slice(0, 16), planArrive: trip.planArrive.slice(0, 16), orderIds: trip.orderIds,
      },
      fields: values => {
        const route = routes.find(item => item.route_code === value(values, "route"));
        const point = String(route?.start_point_id ?? "");
        const orders = data.orders.filter(order => order.pointId === point && !reserved.has(order.id))
          .map(order => option(order.id, order.track + " · Конечный пункт — " + order.destination + " · " + order.weight + " кг"));
        const unavailable = (trip?.orderIds ?? []).filter(id => !orders.some(order => order.id === id));
        const eligibility = "В списке заказы, которые ждут перевозки в пункте отправления и свободны от других запланированных рейсов.";
        return [
          {name: "route", label: "Маршрут", type: "select",
            choices: routes.map(item => option(String(item.route_code), item.route_name))},
          {name: "driver", label: "Водитель", type: "select", choices: data.drivers},
          {name: "vehicle", label: "Автомобиль", type: "select",
            choices: data.references.vehicles.map(row => option(String(row.vehicle_id), row.reg_number))},
          {name: "worker", label: "Работник пункта отправления", type: "select",
            choices: data.workers.filter(worker => worker.pointId === point)},
          {name: "planDepart", label: "Отправление по плану", type: "datetime-local"},
          {name: "planArrive", label: "Прибытие по плану", type: "datetime-local"},
          {
            name: "orderIds", label: "Заказы в составе рейса", type: "checklist",
            choices: [...orders, ...unavailable.map(id => option(id, "Заказ № " + id + " · недоступен по данным ЦО"))],
            hint: route ? eligibility + (unavailable.length ? " Проверьте отмеченные как недоступные заказы перед сохранением." : "") : undefined,
            emptyMessage: route ? "Нет доступных заказов для этого маршрута." : "Выберите маршрут, чтобы увидеть доступные заказы.",
          },
        ];
      },
      save: values => act("planTrip", {...values, id: trip?.id ?? null}),
    });
  }

  return <>
    <div className="work-toolbar">
      <StaffTabs choices={transportSections} selected={section} onChange={next => {setSection(next); setSearch("");}} />
      <Find query={search} setQuery={setSearch}
        label={section === "trips" ? "Поиск по номеру рейса или маршруту" : "Поиск по " + table.searchBy} />
    </div>
    {section === "trips" && <section className="panel work-panel">
      <div className="work-panel-header"><h2>План рейсов</h2>
        <button className="primary" type="button" onClick={() => plan()}>Запланировать рейс</button>
      </div>
      <WorkTable columns={["Рейс", "Маршрут", "Отправление", "Прибытие", "Состав", "Остаток, кг", "Действие"]}
        rows={data.trips.filter(trip => matches(search, trip.id, trip.route, trip.routeName)).map(trip => [
          "№ " + trip.id, trip.routeName, staffTime(trip.planDepart), staffTime(trip.planArrive),
          trip.orderIds.length, trip.capacity,
          trip.depart
            ? (trip.arrive ? "Прибыл" : "Отгружен")
            : <button className="secondary" type="button" onClick={() => plan(trip)}>Изменить план и состав</button>,
        ])} />
    </section>}
    {section === "references" && <section className="panel work-panel">
      <div className="work-panel-header">
        <label className="work-field"><span>Справочник</span>
          <select value={kind} onChange={event => {setKind(event.target.value as ReferenceKind); setSearch("");}}>
            {Object.entries(catalog).map(([key, spec]) => <option key={key} value={key}>{spec.title}</option>)}
          </select>
        </label>
        <button className="primary" type="button" onClick={() => edit()}>Добавить запись</button>
      </div>
      <WorkTable columns={[...table.fields.map(field => field.label), "Действия"]}
        rows={data.references[kind].map(row => ({
          row,
          cells: table.fields.map(field => field.choices?.find(choice => choice.id === String(row[field.name]))?.name ?? row[field.name]),
        })).filter(({row, cells}) => matches(search, ...Object.values(row), ...cells)).map(({row, cells}) => [
          ...cells,
          <div className="work-actions">
            <button className="secondary" type="button" onClick={() => edit(row)}>Изменить</button>
            {table.remove && <button className="secondary" type="button" onClick={() => remove(row)}>Удалить</button>}
          </div>,
        ])} />
    </section>}
    {form && <WorkDialog spec={form} close={() => setForm(undefined)} />}
  </>;
}
