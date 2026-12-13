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

work_dir=$(mktemp -d)
stage_db="logistics_seed_${work_dir##*.}"
stage_created=false
cleanup() {
    if [[ $stage_created == true ]]; then
        dropdb -h office "$stage_db"
    fi
    rm -f -- "$work_dir"/*.csv "$work_dir"/*.sql
    rmdir -- "$work_dir"
}
trap cleanup EXIT
createdb -h office "$stage_db"
stage_created=true
db office -d "$stage_db" -q -f /lab/source/t-2_logistics.sql -f /lab/seed-cohort.sql

phase_query() {
    printf "SELECT EXISTS (SELECT 1 FROM logistics_setup.seed_phase WHERE source_node = '%s' AND phase = '%s')" "$1" "$2"
}

seed_batch() {
    local node=$1 phase=$2 spec table query csv import_sql
    shift 2
    if [[ $(db "$node" -Atc "$(phase_query "$node" "$phase")") == t ]]; then
        printf '%s / %s: загрузка уже выполнена\n' "$node" "$phase"
        return
    fi

    printf '%s / %s\n' "$node" "$phase"
    import_sql="$work_dir/$node-$phase.sql"
    for spec in "$@"; do
        table=${spec%%=*}
        query="SELECT * FROM logistics.$table"
        if [[ $spec == *=* ]]; then
            query=${spec#*=}
        fi
        csv="$work_dir/$node-$table.csv"
        db office -d "$stage_db" -c "COPY ($query) TO STDOUT (FORMAT csv)" > "$csv"
        printf "\\\\copy logistics.%s FROM '%s' (FORMAT csv)\n" "$table" "$csv" >> "$import_sql"
    done
    printf "INSERT INTO logistics_setup.seed_phase (source_node, phase) VALUES ('%s', '%s');\n" \
        "$node" "$phase" >> "$import_sql"
    db "$node" --single-transaction -f "$import_sql"
}

seed_batch office reference \
    'logisticspoints=SELECT * FROM logistics.logisticspoints WHERE point_id IN (1, 2)' \
    cargotypes orderstatuses vehicletypes zonetypes \
    'routes=SELECT * FROM cohort.routes' \
    'workers=SELECT * FROM logistics.workers WHERE point_id IN (1, 2)' drivers vehicles

for node in moscow tver; do
    wait_for "$node" "$(phase_query office reference)"
done

seed_lists() {
    local node=$1 point_id=$2
    local lower=$((point_id * 1000000)) upper=$(((point_id + 1) * 1000000))
    seed_batch "$node" clients_and_places \
        "clients=SELECT * FROM logistics.clients WHERE client_id >= $lower AND client_id < $upper" \
        "storageplaces=SELECT * FROM logistics.storageplaces WHERE point_id = $point_id"
}

seed_lists moscow 1
seed_lists tver 2
for publisher in moscow tver; do
    for subscriber in office moscow tver; do
        wait_for "$subscriber" "$(phase_query "$publisher" clients_and_places)"
    done
done

seed_orders_and_trips() {
    local node=$1 point_id=$2
    seed_batch "$node" orders_and_trips \
        "orders=SELECT o.*, false FROM cohort.orders AS o WHERE origin_point_id = $point_id" \
        "trips=SELECT t.* FROM cohort.trips AS t JOIN cohort.routes AS r USING (route_code) WHERE r.start_point_id = $point_id" \
        "ordertrips=SELECT ot.*, false FROM cohort.ordertrips AS ot JOIN cohort.trips AS t USING (trip_number) JOIN cohort.routes AS r USING (route_code) WHERE r.start_point_id = $point_id"
}

seed_orders_and_trips moscow 1
seed_orders_and_trips tver 2
for publisher in moscow tver; do
    for subscriber in office moscow tver; do
        wait_for "$subscriber" "$(phase_query "$publisher" orders_and_trips)"
    done
done

seed_activity() {
    local node=$1 point_id=$2
    seed_batch "$node" history_and_storage \
        "orderstatushistory=SELECT h.* FROM logistics.orderstatushistory AS h JOIN cohort.orders AS o USING (order_id) WHERE h.point_id = $point_id" \
        "orderstorage=SELECT s.* FROM logistics.orderstorage AS s JOIN cohort.orders AS o USING (order_id) JOIN logistics.storageplaces AS p USING (place_id) WHERE p.point_id = $point_id"
}

seed_activity moscow 1
seed_activity tver 2
for publisher in moscow tver; do
    wait_for office "$(phase_query "$publisher" history_and_storage)"
done
printf 'Начальные данные загружены, обмен завершен.\n'
