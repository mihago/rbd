BEGIN;

\getenv portal_db_password PORTAL_DB_PASSWORD
SELECT 'CREATE ROLE logistics_portal LOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'logistics_portal')
\gexec
ALTER ROLE logistics_portal LOGIN PASSWORD :'portal_db_password';

CREATE SCHEMA IF NOT EXISTS logistics_auth;
REVOKE ALL ON SCHEMA logistics_auth FROM PUBLIC;

CREATE TABLE IF NOT EXISTS logistics_auth.staff_accounts (
    source_table TEXT NOT NULL CHECK (source_table IN ('drivers', 'workers')),
    personnel_number VARCHAR(20) NOT NULL CHECK (btrim(personnel_number) <> ''),
    email VARCHAR(254) CHECK (email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
    password_hash TEXT NOT NULL,
    driver_code VARCHAR(20) GENERATED ALWAYS AS (
        CASE WHEN source_table = 'drivers' THEN personnel_number END
    ) STORED REFERENCES logistics.drivers (driver_code) ON DELETE CASCADE,
    worker_code VARCHAR(20) GENERATED ALWAYS AS (
        CASE WHEN source_table = 'workers' THEN personnel_number END
    ) STORED REFERENCES logistics.workers (worker_code) ON DELETE CASCADE,
    PRIMARY KEY (source_table, personnel_number)
);

CREATE TABLE IF NOT EXISTS logistics_auth.client_accounts (
    client_id BIGINT PRIMARY KEY REFERENCES logistics.clients (client_id) ON DELETE CASCADE,
    phone VARCHAR(16) NOT NULL UNIQUE CHECK (phone ~ '^[+][1-9][0-9]{7,14}$'),
    password_hash TEXT NOT NULL
);

CREATE OR REPLACE FUNCTION logistics_auth.client_credential(login_phone TEXT)
RETURNS TABLE (principal_id TEXT, password_hash TEXT)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
    SELECT a.client_id::TEXT, a.password_hash
    FROM logistics_auth.client_accounts AS a
    JOIN logistics.clients AS c ON c.client_id = a.client_id AND c.phone = a.phone
    WHERE a.phone = login_phone
$function$;

CREATE OR REPLACE FUNCTION logistics_auth.driver_credential(login_number TEXT)
RETURNS TABLE (principal_id TEXT, password_hash TEXT)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
    SELECT d.driver_code::TEXT, a.password_hash
    FROM logistics_auth.staff_accounts AS a
    JOIN logistics.drivers AS d ON d.driver_code = a.driver_code
    WHERE a.source_table = 'drivers' AND a.personnel_number = login_number
$function$;

REVOKE ALL ON ALL TABLES IN SCHEMA logistics_auth FROM PUBLIC, logistics_portal;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA logistics_auth FROM PUBLIC;
GRANT USAGE ON SCHEMA logistics_auth TO logistics_portal;
\if :is_office
GRANT USAGE ON SCHEMA logistics TO logistics_portal;
GRANT EXECUTE ON FUNCTION logistics_auth.client_credential(TEXT), logistics_auth.driver_credential(TEXT)
    TO logistics_portal;

GRANT SELECT (client_id, surname, first_name, patronymic, phone, email)
    ON logistics.clients TO logistics_portal;
GRANT SELECT (driver_code, surname, first_name, patronymic, phone, license_no, license_until)
    ON logistics.drivers TO logistics_portal;
GRANT SELECT (point_id, point_name, address, phone)
    ON logistics.logisticspoints TO logistics_portal;
GRANT SELECT (type_code, type_name) ON logistics.cargotypes TO logistics_portal;
GRANT SELECT (status_code, status_name) ON logistics.orderstatuses TO logistics_portal;
GRANT SELECT (route_code, route_name, start_point_id, end_point_id)
    ON logistics.routes TO logistics_portal;
GRANT SELECT (vehicle_id, vehicle_type, reg_number) ON logistics.vehicles TO logistics_portal;
GRANT SELECT (order_id, track_number, sender_id, recipient_id, cargo_type, origin_point_id,
              dest_point_id, created_at, weight_kg, length_cm, width_cm, height_cm)
    ON logistics.orders TO logistics_portal;
GRANT SELECT (trip_number, route_code, vehicle_id, driver_code, plan_depart_at, plan_arrive_at,
              depart_at, arrive_at)
    ON logistics.trips TO logistics_portal;
GRANT SELECT (order_id, trip_number) ON logistics.ordertrips TO logistics_portal;
GRANT SELECT (history_id, order_id, status_code, point_id, changed_at)
    ON logistics.orderstatushistory TO logistics_portal;
GRANT SELECT (place_id, point_id) ON logistics.storageplaces TO logistics_portal;
GRANT SELECT (order_id, place_id, stored_at, removed_at) ON logistics.orderstorage TO logistics_portal;
\else
REVOKE EXECUTE ON FUNCTION logistics_auth.client_credential(TEXT), logistics_auth.driver_credential(TEXT)
    FROM logistics_portal;
REVOKE USAGE ON SCHEMA logistics FROM logistics_portal;
\endif

COMMIT;
