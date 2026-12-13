-- Настройка диапазонов автоинкремента
-- Выполни после t-2_logistics.sql и до первой вставки с автоматическим ID.
-- Диапазон автоинкремента центра начинается выше учебных ID, с 4 000 000.
-- Для пункта n подставь n * 1000000000000 + 1 в MINVALUE и START WITH,
-- а (n + 1) * 1000000000000 - 1 в MAXVALUE каждой из четырёх команд.

BEGIN;

ALTER TABLE logistics.Clients
    ALTER COLUMN client_id
    SET MINVALUE 4000000
    SET MAXVALUE 999999999999
    SET START WITH 4000000
    RESTART;

ALTER TABLE logistics.StoragePlaces
    ALTER COLUMN place_id
    SET MINVALUE 4000000
    SET MAXVALUE 999999999999
    SET START WITH 4000000
    RESTART;

ALTER TABLE logistics.Orders
    ALTER COLUMN order_id
    SET MINVALUE 4000000
    SET MAXVALUE 999999999999
    SET START WITH 4000000
    RESTART;

ALTER TABLE logistics.OrderStatusHistory
    ALTER COLUMN history_id
    SET MINVALUE 4000000
    SET MAXVALUE 999999999999
    SET START WITH 4000000
    RESTART;

COMMIT;
