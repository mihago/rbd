CREATE OR REPLACE VIEW logistics_ops.economy_orders AS
SELECT order_id AS "ID заказа", track_number AS "Трек-номер",
       sender_id AS "ID отправителя", recipient_id AS "ID получателя",
       cargo_type AS "Код типа груза", acceptor_id AS "ID приёмщика",
       origin_point_id AS "ID пункта отправления", dest_point_id AS "ID пункта назначения",
       created_at::text AS "Принят", weight_kg AS "Масса, кг", length_cm AS "Длина, см",
       width_cm AS "Ширина, см", height_cm AS "Высота, см", decl_value AS "Объявленная стоимость",
       comment AS "Комментарий", dispatched::text AS "Отгружен"
FROM logistics.orders;

CREATE OR REPLACE VIEW logistics_ops.economy_order_history AS
SELECT history_id AS "ID записи", order_id AS "ID заказа", status_code AS "Код статуса",
       point_id AS "ID пункта", worker_id AS "ID работника", changed_at::text AS "Время изменения",
       comment AS "Комментарий"
FROM logistics.orderstatushistory;

CREATE OR REPLACE VIEW logistics_ops.economy_trips AS
SELECT trip_number AS "Рейс", route_code AS "Код маршрута", vehicle_id AS "ID автомобиля",
       driver_code AS "Табельный номер водителя", send_worker_id AS "ID отправляющего",
       recv_worker_id AS "ID принимающего", plan_depart_at::text AS "Отправление по плану",
       plan_arrive_at::text AS "Прибытие по плану", depart_at::text AS "Отправление",
       arrive_at::text AS "Прибытие", remaining_capacity AS "Остаток грузоподъёмности, кг"
FROM logistics.trips;

CREATE OR REPLACE VIEW logistics_ops.economy_order_trips AS
SELECT order_id AS "ID заказа", trip_number AS "Рейс", dispatched::text AS "Отгружен"
FROM logistics.ordertrips;

CREATE OR REPLACE VIEW logistics_ops.economy_order_storage AS
SELECT order_id AS "ID заказа", place_id AS "ID места",
       stored_at::text AS "Размещён", removed_at::text AS "Снят с хранения"
FROM logistics.orderstorage;

CREATE OR REPLACE VIEW logistics_ops.economy_storage_places AS
SELECT place_id AS "ID места", point_id AS "ID пункта", zone_code AS "Код зоны", place_code AS "Код места"
FROM logistics.storageplaces;

CREATE OR REPLACE VIEW logistics_ops.economy_routes AS
SELECT route_code AS "Код маршрута", route_name AS "Маршрут", start_point_id AS "ID пункта отправления",
       end_point_id AS "ID пункта назначения", distance_km AS "Расстояние, км"
FROM logistics.routes;

CREATE OR REPLACE VIEW logistics_ops.economy_vehicles AS
SELECT vehicle_id AS "ID автомобиля", vehicle_type AS "Тип автомобиля", reg_number AS "Госномер",
       vin AS "VIN", load_kg AS "Грузоподъёмность, кг", volume_m3 AS "Полезный объём, м³"
FROM logistics.vehicles;

CREATE OR REPLACE VIEW logistics_ops.economy_vehicle_types AS
SELECT type_name AS "Тип автомобиля", description AS "Описание"
FROM logistics.vehicletypes;

CREATE OR REPLACE VIEW logistics_ops.economy_points AS
SELECT point_id AS "ID пункта", point_code AS "Код пункта", point_name AS "Название",
       address AS "Адрес", phone AS "Телефон"
FROM logistics.logisticspoints;

CREATE OR REPLACE VIEW logistics_ops.economy_workers AS
SELECT worker_id AS "ID работника", worker_code AS "Табельный номер", surname AS "Фамилия",
       first_name AS "Имя", patronymic AS "Отчество", phone AS "Телефон", point_id AS "ID пункта"
FROM logistics.workers;

CREATE OR REPLACE VIEW logistics_ops.economy_drivers AS
SELECT driver_code AS "Табельный номер", surname AS "Фамилия", first_name AS "Имя",
       patronymic AS "Отчество", phone AS "Телефон", license_no AS "Номер удостоверения",
       license_until::text AS "Действует до"
FROM logistics.drivers;

CREATE OR REPLACE VIEW logistics_ops.economy_cargo_types AS
SELECT type_code AS "Код типа груза", type_name AS "Название", description AS "Описание"
FROM logistics.cargotypes;

CREATE OR REPLACE VIEW logistics_ops.economy_order_statuses AS
SELECT status_code AS "Код статуса", status_name AS "Название", description AS "Описание"
FROM logistics.orderstatuses;

CREATE OR REPLACE VIEW logistics_ops.economy_zone_types AS
SELECT zone_code AS "Код зоны", zone_name AS "Название", description AS "Описание"
FROM logistics.zonetypes;

GRANT SELECT ON logistics_ops.economy_orders, logistics_ops.economy_order_history,
    logistics_ops.economy_trips, logistics_ops.economy_order_trips, logistics_ops.economy_order_storage,
    logistics_ops.economy_storage_places, logistics_ops.economy_routes, logistics_ops.economy_vehicles,
    logistics_ops.economy_vehicle_types, logistics_ops.economy_points, logistics_ops.economy_workers,
    logistics_ops.economy_drivers, logistics_ops.economy_cargo_types, logistics_ops.economy_order_statuses,
    logistics_ops.economy_zone_types TO logistics_portal_staff;
