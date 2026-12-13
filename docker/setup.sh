#!/usr/bin/env bash
set -euo pipefail
source /lab/common.sh

# Обновление стенда, созданного до переноса регистрации клиентов в пункты.
if [[ $(db office -Atc "SELECT EXISTS (SELECT FROM pg_publication WHERE pubname = 'pub_clients')") == t ]]; then
    db office --single-transaction -f - <<'SQL'
SELECT 'ALTER PUBLICATION pub_reference ADD TABLE logistics_setup.seed_phase'
WHERE NOT EXISTS (
    SELECT FROM pg_publication_tables
    WHERE pubname = 'pub_reference' AND schemaname = 'logistics_setup' AND tablename = 'seed_phase'
)
\gexec
\i /lab/office-client-registration.sql
SQL
    for node in moscow tver; do
        db "$node" <<'SQL'
SELECT 'ALTER SUBSCRIPTION from_office SET PUBLICATION pub_reference WITH (copy_data = false)'
WHERE EXISTS (
    SELECT FROM pg_subscription WHERE subname = 'from_office' AND 'pub_clients' = ANY(subpublications)
)
\gexec
SQL
    done
    db office -c 'DROP PUBLICATION pub_clients'
fi

subscribe() {
    local subscriber=$1 publisher=$2 publications=$3 escaped_password connection
    escaped_password=${REPLICATION_PASSWORD//\\/\\\\}
    escaped_password=${escaped_password//\'/\\\'}
    connection="host=$publisher port=5432 dbname=$PGDATABASE user=logistics_repl password='$escaped_password' connect_timeout=5"

    db "$subscriber" -v "subscription=from_$publisher" -v "connection=$connection" \
        -v "slot=${subscriber}_from_$publisher" -v "publications=$publications" <<'SQL'
SELECT format(
    'CREATE SUBSCRIPTION %I CONNECTION %L PUBLICATION %s WITH (copy_data = false, origin = none, slot_name = %L)',
    :'subscription', :'connection', :'publications', :'slot'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_subscription WHERE subname = :'subscription')
\gexec
SQL
}

subscribe office moscow 'pub_clients, pub_operations'
subscribe office tver 'pub_clients, pub_operations'
subscribe moscow office 'pub_reference'
subscribe moscow tver 'pub_clients, pub_dispatched'
subscribe tver office 'pub_reference'
subscribe tver moscow 'pub_clients, pub_dispatched'

phase_query() {
    printf "SELECT EXISTS (SELECT 1 FROM logistics_setup.seed_phase WHERE source_node = '%s' AND phase = '%s')" "$1" "$2"
}

seed_batch() {
    local node=$1 phase=$2
    if [[ $(db "$node" -Atc "$(phase_query "$node" "$phase")") == t ]]; then
        printf '%s / %s: загрузка уже выполнена\n' "$node" "$phase"
        return
    fi

    printf '%s / %s\n' "$node" "$phase"
    db "$node" --single-transaction -v "$phase=true" -f "/lab/seed-$node.sql" \
        -c "INSERT INTO logistics_setup.seed_phase (source_node, phase) VALUES ('$node', '$phase')"
}

seed_regional_phase() {
    local phase=$1 publisher subscriber
    shift
    for publisher in moscow tver; do
        seed_batch "$publisher" "$phase"
    done
    for publisher in moscow tver; do
        for subscriber in "$@"; do
            wait_for "$subscriber" "$(phase_query "$publisher" "$phase")"
        done
    done
}

seed_batch office reference
for node in moscow tver; do
    wait_for "$node" "$(phase_query office reference)"
done

seed_regional_phase clients_and_places office moscow tver
seed_regional_phase orders_and_trips office moscow tver
seed_regional_phase history_and_storage office
printf 'Начальные данные загружены, обмен завершен.\n'
