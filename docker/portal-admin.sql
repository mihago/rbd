BEGIN;

\getenv portal_admin_db_password PORTAL_ADMIN_DB_PASSWORD
SELECT 'CREATE ROLE logistics_portal_admin LOGIN NOINHERIT'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'logistics_portal_admin')
\gexec
ALTER ROLE logistics_portal_admin LOGIN PASSWORD :'portal_admin_db_password';

CREATE OR REPLACE FUNCTION logistics_auth.list_staff_accounts()
RETURNS TABLE (
    source_table TEXT,
    personnel_number TEXT,
    name TEXT,
    point TEXT,
    email TEXT,
    has_account BOOLEAN
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
    SELECT staff.source_table, staff.personnel_number, staff.name,
           staff.point, a.email::TEXT, a.personnel_number IS NOT NULL
    FROM (
        SELECT 'workers'::TEXT AS source_table, w.worker_code::TEXT AS personnel_number,
               concat_ws(' ', w.surname, w.first_name, w.patronymic) AS name,
               p.point_name::TEXT AS point
        FROM logistics.workers AS w
        LEFT JOIN logistics.logisticspoints AS p USING (point_id)
        UNION ALL
        SELECT 'drivers', d.driver_code::TEXT,
               concat_ws(' ', d.surname, d.first_name, d.patronymic), NULL::TEXT
        FROM logistics.drivers AS d
    ) AS staff
    LEFT JOIN logistics_auth.staff_accounts AS a USING (source_table, personnel_number)
    ORDER BY staff.source_table, staff.name, staff.personnel_number
$function$;

CREATE OR REPLACE FUNCTION logistics_auth.create_staff_account(
    account_source TEXT, account_number TEXT, account_email TEXT, account_hash TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
    INSERT INTO logistics_auth.staff_accounts (source_table, personnel_number, email, password_hash)
    VALUES (account_source, account_number, account_email, account_hash)
    ON CONFLICT (source_table, personnel_number) DO NOTHING;
    RETURN FOUND;
END;
$function$;

REVOKE EXECUTE ON FUNCTION logistics_auth.list_staff_accounts(),
    logistics_auth.create_staff_account(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, logistics_portal;
GRANT USAGE ON SCHEMA logistics_auth TO logistics_portal_admin;
GRANT EXECUTE ON FUNCTION logistics_auth.list_staff_accounts(),
    logistics_auth.create_staff_account(TEXT, TEXT, TEXT, TEXT) TO logistics_portal_admin;

COMMIT;
