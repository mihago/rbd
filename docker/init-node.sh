#!/usr/bin/env bash
set -euo pipefail

psql_node=(psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB")

# Первая транзакция исходного файла содержит схему и btree_gist.
sed -n '1,/^COMMIT;[[:space:]]*$/p' /lab/source/t-2_logistics.sql | "${psql_node[@]}"

min_id=$((NODE_NUMBER * 1000000000000 + 1))
max_id=$(((NODE_NUMBER + 1) * 1000000000000 - 1))
if [[ $NODE_NUMBER == 0 ]]; then
    min_id=4000000
    "${psql_node[@]}" -f /lab/source/t-2_logistics_id_ranges.sql
else
    sed -e "s/4000000/$min_id/g" -e "s/999999999999/$max_id/g" \
        /lab/source/t-2_logistics_id_ranges.sql | "${psql_node[@]}"
fi

# Рейсы создаются на узле отправления, поэтому их ключи тоже делим по узлам.
"${psql_node[@]}" -c "ALTER TABLE logistics.trips ALTER COLUMN trip_number
    SET MINVALUE $min_id SET MAXVALUE $max_id SET START WITH $min_id RESTART;"

is_office=false
if [[ $NODE_NUMBER == 0 ]]; then
    is_office=true
fi
"${psql_node[@]}" -v is_office="$is_office" -v repl_password="$REPLICATION_PASSWORD" \
    -f /lab/publications.sql
