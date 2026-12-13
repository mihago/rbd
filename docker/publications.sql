BEGIN;

CREATE SCHEMA logistics_setup;
CREATE TABLE logistics_setup.seed_phase (
    source_node text NOT NULL,
    phase text NOT NULL,
    PRIMARY KEY (source_node, phase)
);

ALTER TABLE logistics.orders ADD COLUMN dispatched boolean NOT NULL DEFAULT false;
ALTER TABLE logistics.ordertrips ADD COLUMN dispatched boolean NOT NULL DEFAULT false;

CREATE ROLE logistics_repl WITH LOGIN REPLICATION PASSWORD :'repl_password';
GRANT CONNECT ON DATABASE logistics TO logistics_repl;
GRANT USAGE ON SCHEMA logistics, logistics_setup TO logistics_repl;
GRANT SELECT ON ALL TABLES IN SCHEMA logistics, logistics_setup TO logistics_repl;

\if :is_office
CREATE PUBLICATION pub_reference FOR TABLE
    logistics.logisticspoints, logistics.cargotypes, logistics.orderstatuses,
    logistics.vehicletypes, logistics.zonetypes, logistics.routes,
    logistics.workers, logistics.drivers, logistics.vehicles, logistics_setup.seed_phase
    WITH (publish = 'insert, update, delete');
\ir office-client-registration.sql
\else
CREATE PUBLICATION pub_clients FOR TABLE logistics.clients, logistics_setup.seed_phase
    WITH (publish = 'insert, update, delete');

CREATE PUBLICATION pub_operations FOR TABLE
    logistics.storageplaces, logistics.orders, logistics.trips,
    logistics.ordertrips, logistics.orderstatushistory, logistics.orderstorage
    WITH (publish = 'insert, update, delete');

-- Фильтры UPDATE/DELETE должны использовать столбцы replica identity.
ALTER TABLE logistics.trips REPLICA IDENTITY FULL;
ALTER TABLE logistics.orders REPLICA IDENTITY FULL;
ALTER TABLE logistics.ordertrips REPLICA IDENTITY FULL;

CREATE PUBLICATION pub_dispatched FOR TABLE
    logistics.trips WHERE (depart_at IS NOT NULL),
    logistics.orders WHERE (dispatched),
    logistics.ordertrips WHERE (dispatched)
    WITH (publish = 'insert, update, delete');

CREATE FUNCTION logistics.mark_dispatched_orders() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE logistics.orders AS o
    SET dispatched = true
    FROM logistics.ordertrips AS ot
    WHERE ot.trip_number = NEW.trip_number
      AND o.order_id = ot.order_id
      AND NOT o.dispatched;

    UPDATE logistics.ordertrips
    SET dispatched = true
    WHERE trip_number = NEW.trip_number AND NOT dispatched;

    RETURN NULL;
END;
$$;

-- При начальной загрузке состав рейса добавляется после его карточки в той же транзакции.
CREATE CONSTRAINT TRIGGER mark_dispatched_orders
    AFTER INSERT OR UPDATE OF depart_at ON logistics.trips
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW WHEN (NEW.depart_at IS NOT NULL)
    EXECUTE FUNCTION logistics.mark_dispatched_orders();
\endif

COMMIT;
