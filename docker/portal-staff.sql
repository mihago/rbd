BEGIN;

\getenv staff_db_password PORTAL_STAFF_DB_PASSWORD
SELECT 'CREATE ROLE logistics_portal_staff LOGIN NOINHERIT'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'logistics_portal_staff')
\gexec
ALTER ROLE logistics_portal_staff LOGIN PASSWORD :'staff_db_password';

ALTER TABLE logistics_auth.staff_accounts ADD COLUMN IF NOT EXISTS office_role TEXT;
ALTER TABLE logistics_auth.staff_accounts DROP CONSTRAINT IF EXISTS staff_accounts_source_table_check;
ALTER TABLE logistics_auth.staff_accounts DROP CONSTRAINT IF EXISTS staff_accounts_scope;
ALTER TABLE logistics_auth.staff_accounts ADD CONSTRAINT staff_accounts_scope CHECK (
    (source_table IN ('drivers', 'workers') AND office_role IS NULL) OR
    (source_table = 'office' AND office_role IS NOT NULL AND office_role IN ('hr', 'transport', 'economy'))
);
GRANT SELECT (office_role) ON logistics_auth.staff_accounts TO logistics_repl;

CREATE SCHEMA IF NOT EXISTS logistics_ops;
REVOKE ALL ON SCHEMA logistics_ops FROM PUBLIC;
GRANT USAGE ON SCHEMA logistics_ops TO logistics_portal_staff;
CREATE OR REPLACE VIEW logistics_ops.local_node AS
SELECT :local_point::BIGINT AS point_id;

CREATE OR REPLACE FUNCTION logistics_auth.staff_credential(login TEXT)
RETURNS TABLE (principal_id TEXT, password_hash TEXT, staff_role TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
    SELECT w.worker_id::TEXT, a.password_hash, 'point'::TEXT
    FROM logistics_auth.staff_accounts AS a
    JOIN logistics.workers AS w ON w.worker_code = a.worker_code
    JOIN logistics_ops.local_node AS n ON n.point_id = w.point_id
    WHERE a.source_table = 'workers' AND a.personnel_number = login
    UNION ALL
    SELECT a.personnel_number::TEXT, a.password_hash, a.office_role
    FROM logistics_auth.staff_accounts AS a
    CROSS JOIN logistics_ops.local_node AS n
    WHERE n.point_id = 0 AND a.source_table = 'office' AND a.personnel_number = login
$function$;
REVOKE ALL ON FUNCTION logistics_auth.staff_credential(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION logistics_auth.staff_credential(TEXT) TO logistics_portal;

\ir portal-positions.sql

\if :is_office
\ir portal-office.sql
\else
\ir portal-point.sql
\ir portal-planning.sql
\endif

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA logistics_ops FROM PUBLIC;
REVOKE EXECUTE ON ALL PROCEDURES IN SCHEMA logistics_ops FROM PUBLIC;
COMMIT;
