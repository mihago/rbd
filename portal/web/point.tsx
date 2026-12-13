import {useState} from "react";
import type {PointClient, PointData, PointTrip, StaffOrder, StoragePlace} from "../staff-protocol.js";
import {
  Find, matches, option, StaffTabs, staffTime, value, WorkDialog, WorkTable, type Action, type Field, type FormSpec,
} from "./work-ui.js";

const sections = [
  option("orders", "Заказы"), option("trips", "Рейсы"), option("clients", "Клиенты"), option("places", "Места хранения"),
];
const searchLabels: Record<string, string> = {
  orders: "Поиск по трек-номеру, статусу или пунктам",
  trips: "Поиск по номеру рейса или маршруту",
  clients: "Поиск по ФИО или телефону",
  places: "Поиск по коду места, коду или названию зоны",
};
const optionalName = (name: string, label: string): Field => ({name, label, required: false, maxLength: 60});

export function PointCabinet({data, act}: {data: PointData; act: Action}) {
  const [section, setSection] = useState("orders");
  const [search, setSearch] = useState("");
  const [orderId, setOrderId] = useState("");
  const [tripId, setTripId] = useState("");
  const [form, setForm] = useState<FormSpec>();
  const order = data.orders.find(item => item.id === orderId);
  const trip = data.trips.find(item => item.id === tripId);
  const places = data.places.map(place => option(place.id, place.code));
  const clients = data.clients.map(client => option(client.id, client.name + " · " + client.phone));

  function receiveOrder() {
    setForm({
      title: "Принять заказ", submit: "Принять",
      fields: [
        {name: "senderId", label: "Отправитель", type: "select", choices: clients},
        {name: "recipientId", label: "Получатель", type: "select", choices: clients},
        {name: "destinationId", label: "Пункт назначения", type: "select",
          choices: data.points.filter(point => point.id !== data.pointId)},
        {name: "cargoType", label: "Тип груза", type: "select", choices: data.cargoTypes},
        {name: "weight", label: "Масса, кг", type: "number"},
        {name: "length", label: "Длина, см", type: "number"},
        {name: "width", label: "Ширина, см", type: "number"},
        {name: "height", label: "Высота, см", type: "number"},
        {name: "declared", label: "Объявленная стоимость, руб.", type: "number", required: false},
        {name: "comment", label: "Комментарий", type: "textarea", required: false, maxLength: 500},
      ],
      save: values => act("acceptOrder", values),
    });
  }

  function clientForm(client?: PointClient) {
    const fields: Field[] = [
      {name: "phone", label: "Телефон", type: "tel", maxLength: 30},
      {name: "email", label: "Электронная почта", type: "email", maxLength: 100, required: false},
      {name: "passport", label: "Паспорт", maxLength: 10, required: false},
    ];
    if (client) {
      fields.push({name: "verified", label: "Контакты и документы проверены", type: "checkbox", required: true});
    } else {
      fields.unshift(optionalName("surname", "Фамилия"), optionalName("firstName", "Имя"), optionalName("patronymic", "Отчество"));
    }
    setForm({
      title: client ? "Изменить данные клиента" : "Зарегистрировать клиента",
      summary: client?.name,
      fields,
      initial: client && {phone: client.phone, email: client.email ?? "", passport: client.passport ?? ""},
      save: values => act("saveClient", {...values, id: client?.id ?? null}),
    });
  }

  function placeForm(place?: StoragePlace) {
    setForm({
      title: place ? "Изменить место хранения" : "Добавить место хранения",
      fields: [{name: "code", label: "Код места", maxLength: 20},
        {name: "zone", label: "Зона", type: "select", choices: data.zones}],
      initial: place && {code: place.code, zone: place.zone},
      save: values => act("savePlace", {...values, id: place?.id ?? null}),
    });
  }

  function changeStorage(item: StaffOrder, remove = false) {
    setForm({
      title: remove ? "Снять с хранения" : "Разместить на хранение",
      summary: item.track, submit: remove ? "Снять" : "Разместить",
      fields: remove ? [] : [{name: "place", label: "Место хранения", type: "select", choices: places}],
      save: values => act("storeOrder", {id: item.id, place: remove ? null : value(values, "place")}),
    });
  }

  function give(item: StaffOrder) {
    setForm({
      title: "Выдать заказ", summary: item.track, submit: "Выдать",
      fields: [{name: "phone", label: "Подтверждённый телефон получателя", type: "tel", maxLength: 30}],
      save: values => act("deliverOrder", {id: item.id, phone: value(values, "phone")}),
    });
  }

  function comment(item: StaffOrder) {
    setForm({
      title: "Изменить комментарий", summary: item.track,
      fields: [{name: "comment", label: "Комментарий заказа", type: "textarea", maxLength: 500, required: false}],
      initial: {comment: item.comment ?? ""},
      save: values => act("updateComment", {id: item.id, comment: value(values, "comment")}),
    });
  }

  function moveTrip(item: PointTrip) {
    const outgoing = item.outgoing;
    const fields: Field[] = [{name: "scans", label: "Фактические трек-номера", type: "textarea",
      hint: "Сканируйте или введите по одному номеру на строку."}];
    if (!outgoing) {
      for (const cargo of item.cargo) {
        fields.push({name: cargo.id, label: "Место для " + cargo.track, type: "select", choices: places});
      }
    }
    setForm({
      title: outgoing ? "Сверить состав и отгрузить" : "Принять рейс",
      summary: "Рейс № " + item.id + " · " + item.route,
      submit: outgoing ? "Отгрузить" : "Принять",
      fields,
      save: values => act(outgoing ? "dispatchTrip" : "acceptTrip", {
        id: item.id,
        scans: value(values, "scans").split(/[\s,]+/).filter(Boolean),
        places: Object.fromEntries(item.cargo.map(cargo => [cargo.id, value(values, cargo.id)])),
      }),
    });
  }

  return <>
    <div className="work-toolbar">
      <StaffTabs choices={sections} selected={section} onChange={next => {setSection(next); setSearch("");}} />
      <Find query={search} setQuery={setSearch} label={searchLabels[section]} />
    </div>
    {section === "orders" && <section className="panel work-panel">
      <div className="work-panel-header"><h2>Заказы</h2><button className="primary" type="button" onClick={receiveOrder}>Принять заказ</button></div>
      {order && <div className="work-detail">
        <h3>{order.track}</h3>
        <dl className="work-facts">
          <div><dt>Статус на узле</dt><dd>{order.status ?? "—"}</dd></div>
          <div><dt>Местонахождение</dt><dd>{order.location ?? "В пути"}</dd></div>
          <div><dt>Место хранения</dt><dd>{order.place ?? "—"}</dd></div>
        </dl>
        {order.comment && <p className="work-note">{order.comment}</p>}
        <div className="work-actions">
          {order.here && order.statusCode !== "DELIVERED" && <button type="button" className="secondary" onClick={() => changeStorage(order)}>На хранение</button>}
          {order.place && order.here && order.statusCode !== "DELIVERED" && <button type="button" className="secondary" onClick={() => changeStorage(order, true)}>Снять с хранения</button>}
          {order.commentAllowed && <button type="button" className="secondary" onClick={() => comment(order)}>Комментарий</button>}
          {order.canGive && <button type="button" className="primary" onClick={() => give(order)}>Выдать</button>}
        </div>
        <h4>История статусов</h4>
        <WorkTable columns={["Статус", "Пункт", "Время"]} rows={order.history.map(event => [event.label, event.point, staffTime(event.at)])} />
      </div>}
      <WorkTable columns={["Трек-номер", "Откуда", "Куда", "Статус на узле", "Место"]}
        rows={data.orders.filter(item => matches(search, item.track, item.status, item.origin, item.destination)).map(item => [
          <button type="button" className="work-link" onClick={() => setOrderId(item.id)}>{item.track}</button>,
          item.origin, item.destination, item.status, item.location,
        ])} />
    </section>}

    {section === "trips" && <section className="panel work-panel">
      <div className="work-panel-header"><h2>Рейсы пункта</h2></div>
      {trip && <div className="work-detail">
        <h3>Рейс № {trip.id} · {trip.route}</h3>
        <dl className="work-facts">
          <div><dt>Отправление по плану</dt><dd>{staffTime(trip.planDepart)}</dd></div>
          <div><dt>Фактическое отправление</dt><dd>{staffTime(trip.depart)}</dd></div>
          <div><dt>Фактическое прибытие</dt><dd>{staffTime(trip.arrive)}</dd></div>
        </dl>
        <h4>Утверждённый состав</h4>
        <WorkTable columns={["Трек-номер"]} rows={trip.cargo.map(item => [item.track])} />
        {trip.cargo.length > 0 && ((trip.outgoing && !trip.depart) || (!trip.outgoing && !trip.arrive))
          && <div className="work-actions"><button type="button" className="primary" onClick={() => moveTrip(trip)}>
            {trip.outgoing ? "Сверить и отгрузить" : "Принять рейс"}
          </button></div>}
      </div>}
      <WorkTable columns={["Рейс", "Маршрут", "Отправление по плану", "Состояние"]}
        rows={data.trips.filter(item => matches(search, item.id, item.route)).map(item => [
          <button type="button" className="work-link" onClick={() => setTripId(item.id)}>№ {item.id}</button>,
          item.route, staffTime(item.planDepart), item.arrive ? "Прибыл" : item.depart ? "В пути" : "Запланирован",
        ])} />
    </section>}

    {section === "clients" && <section className="panel work-panel">
      <div className="work-panel-header"><h2>Клиенты</h2><button className="primary" type="button" onClick={() => clientForm()}>Зарегистрировать клиента</button></div>
      <WorkTable columns={["ФИО", "Телефон", "Почта", "Действие"]}
        rows={data.clients.filter(client => matches(search, client.name, client.phone)).map(client => [
          client.name, client.phone, client.email,
          <button type="button" className="secondary" onClick={() => clientForm(client)}>Изменить</button>,
        ])} />
    </section>}

    {section === "places" && <section className="panel work-panel">
      <div className="work-panel-header"><h2>Места хранения</h2><button className="primary" type="button" onClick={() => placeForm()}>Добавить место</button></div>
      <WorkTable columns={["Место", "Зона", "Занятость", "Действия"]}
        rows={data.places.map(place => ({place, zone: data.zones.find(item => item.id === place.zone)?.name ?? place.zone}))
          .filter(({place, zone}) => matches(search, place.code, place.zone, zone)).map(({place, zone}) => [
            place.code, zone, place.occupied ? "Занято" : "Свободно",
            <div className="work-actions">
              <button type="button" className="secondary" onClick={() => placeForm(place)}>Изменить</button>
              <button type="button" className="secondary" onClick={() => setForm({
                title: "Удалить место хранения", summary: place.code, submit: "Удалить", fields: [],
                save: () => act("deletePlace", {id: place.id}),
              })}>Удалить</button>
            </div>,
          ])} />
    </section>}
    {form && <WorkDialog spec={form} close={() => setForm(undefined)} />}
  </>;
}
