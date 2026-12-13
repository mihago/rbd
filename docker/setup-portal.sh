#!/usr/bin/env bash
set -euo pipefail
source /lab/common.sh

: "${PORTAL_DB_PASSWORD:?Задайте пароль роли logistics_portal}"
for node in moscow tver; do
    if [[ $(db "$node" -Atc "SELECT EXISTS (SELECT FROM pg_subscription WHERE subname = 'from_office')") != t ]]; then
        printf 'Сначала настройте репликацию t2 на узле %s.\n' "$node" >&2
        exit 1
    fi
done

db office -q -v is_office=true -f /lab/portal-auth.sql
for node in moscow tver; do
    db "$node" -q -v is_office=false -f /lab/portal-auth.sql
done

if [[ -n ${PORTAL_STAFF_DB_PASSWORD:-} ]]; then
    db office -q -v local_point=0 -v is_office=true -f /lab/portal-staff.sql
    db moscow -q -v local_point=1 -v is_office=false -f /lab/portal-staff.sql
    db tver -q -v local_point=2 -v is_office=false -f /lab/portal-staff.sql
fi

if [[ -n ${PORTAL_ADMIN_DB_PASSWORD:-} ]]; then
    db office -q -f /lab/portal-admin.sql
fi

db office -q --single-transaction -f - <<'SQL'
GRANT USAGE ON SCHEMA logistics_auth TO logistics_repl;
GRANT SELECT ON logistics_auth.staff_accounts, logistics_auth.client_accounts TO logistics_repl;
SELECT 'CREATE PUBLICATION pub_portal_accounts FOR TABLE '
       'logistics_auth.staff_accounts, logistics_auth.client_accounts'
WHERE NOT EXISTS (SELECT FROM pg_publication WHERE pubname = 'pub_portal_accounts')
\gexec
SQL

for node in moscow tver; do
    db "$node" -q -f - <<'SQL'
SELECT 'ALTER SUBSCRIPTION from_office ADD PUBLICATION pub_portal_accounts WITH (copy_data = true)'
FROM pg_subscription
WHERE subname = 'from_office' AND NOT ('pub_portal_accounts' = ANY (subpublications))
\gexec
SQL
    wait_for "$node" "SELECT count(*) = 2 FROM pg_subscription_rel AS rel
        JOIN pg_subscription AS sub ON sub.oid = rel.srsubid
        WHERE sub.subname = 'from_office' AND rel.srsubstate = 'r'
        AND rel.srrelid IN (
            'logistics_auth.staff_accounts'::regclass, 'logistics_auth.client_accounts'::regclass
        )"
done
printf 'Таблицы входа подготовлены на ЦО, в Москве и Твери.\n'
