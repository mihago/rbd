#!/usr/bin/env bash
set -euo pipefail
source /lab/common.sh

printf '\n== Начальные данные и подписки ==\n'
for node in office moscow tver; do
    printf '\n%s\n' "$node"
    wait_for "$node" "SELECT count(*) = 2 FROM pg_stat_subscription WHERE worker_type = 'apply' AND pid IS NOT NULL"
    db "$node" <<'SQL'
SELECT subname, worker_type, pid IS NOT NULL AS active
FROM pg_stat_subscription ORDER BY subname;

SELECT (SELECT count(*) FROM logistics.logisticspoints) AS points,
       (SELECT count(*) FROM logistics.clients) AS clients,
       (SELECT count(*) FROM logistics.storageplaces) AS places,
       (SELECT count(*) FROM logistics.orders) AS orders,
       (SELECT count(*) FROM logistics.trips) AS trips,
       (SELECT count(*) FROM logistics.ordertrips) AS trip_items,
       (SELECT count(*) FROM logistics.orderstatushistory) AS events,
       (SELECT count(*) FROM logistics.orderstorage) AS storage_events;

SELECT trip_number, route_code, depart_at IS NOT NULL AS dispatched
FROM logistics.trips WHERE trip_number IN (8, 10) ORDER BY trip_number;
SQL
done

tag="RBD-$(date +%s)-$RANDOM"
phone="+79${tag//[^0-9]/}"
phone=${phone:0:16}
moscow_phone="+78${phone:3}"
trip_id=0
paused=false

cleanup() {
    if [[ $paused == true ]]; then
        db office -qc 'ALTER SUBSCRIPTION from_tver ENABLE'
    fi
    db tver -q -v "tag=$tag" -v "trip_id=$trip_id" <<'SQL'
BEGIN;
DELETE FROM logistics.ordertrips WHERE trip_number = :'trip_id'::bigint;
DELETE FROM logistics.trips WHERE trip_number = :'trip_id'::bigint;
DELETE FROM logistics.orders WHERE track_number = :'tag';
DELETE FROM logistics.clients WHERE first_name = :'tag';
COMMIT;
SQL
    db moscow -qc "DELETE FROM logistics.clients WHERE first_name = '$tag-MSK' AND phone = '$moscow_phone'"
    db office -qc "DELETE FROM logistics.cargotypes WHERE type_code = '$tag'"
}
trap cleanup EXIT

printf '\n== Справочник из ЦО в оба пункта ==\n'
db office -qc "INSERT INTO logistics.cargotypes (type_code, type_name) VALUES ('$tag', '$tag')"
for node in moscow tver; do
    wait_for "$node" "SELECT EXISTS (SELECT FROM logistics.cargotypes WHERE type_code = '$tag')"
done
db office -qc "UPDATE logistics.cargotypes SET description = 'Проверка репликации' WHERE type_code = '$tag'"
for node in moscow tver; do
    wait_for "$node" "SELECT EXISTS (SELECT FROM logistics.cargotypes WHERE type_code = '$tag' AND description IS NOT NULL)"
    db "$node" -c "SELECT type_code, description FROM logistics.cargotypes WHERE type_code = '$tag'"
done

printf '\n== Регистрация клиентов в логистических пунктах ==\n'
db office <<'SQL'
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_publication_tables WHERE schemaname = 'logistics' AND tablename = 'clients') THEN
        RAISE EXCEPTION 'ЦО публикует таблицу клиентов';
    END IF;

    BEGIN
        INSERT INTO logistics.clients (first_name, phone) VALUES ('Проверка точки регистрации', '+70000000000');
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'Локальная вставка клиента на ЦО отклонена';
        RETURN;
    END;
    RAISE EXCEPTION 'ЦО разрешил локальную регистрацию клиента';
END;
$$;
SQL

moscow_client_id=$(db moscow -qAtc "INSERT INTO logistics.clients (first_name, phone) VALUES ('$tag-MSK', '$moscow_phone') RETURNING client_id")
for node in office tver; do
    wait_for "$node" "SELECT EXISTS (SELECT FROM logistics.clients WHERE client_id = $moscow_client_id)"
done
printf 'Клиент %s из Москвы появился в ЦО и Твери.\n' "$moscow_client_id"

printf '\n== Клиент из Твери и накопление изменений ==\n'
[[ $(db office -Atc "SELECT subenabled FROM pg_subscription WHERE subname = 'from_tver'") == t ]]
paused=true
db office -qc 'ALTER SUBSCRIPTION from_tver DISABLE'
wait_for office "SELECT NOT EXISTS (SELECT FROM pg_stat_subscription WHERE subname = 'from_tver' AND pid IS NOT NULL)"

client_id=$(db tver -qAtc "INSERT INTO logistics.clients (first_name, phone) VALUES ('$tag', '$phone') RETURNING client_id")
client_visible="SELECT EXISTS (SELECT FROM logistics.clients WHERE client_id = $client_id)"
wait_for moscow "$client_visible"
[[ $(db office -Atc "$client_visible") == f ]]
printf 'Клиент %s доступен в Твери и Москве, подписка ЦО приостановлена.\n' "$client_id"

db office -qc 'ALTER SUBSCRIPTION from_tver ENABLE'
paused=false
wait_for office "$client_visible"
printf 'После включения подписки тот же клиент появился в ЦО.\n'

printf '\n== Отгрузка из Твери в Москву ==\n'
ids=$(db tver -qAt -F '|' -v "tag=$tag" -v "client_id=$client_id" <<'SQL'
BEGIN;
INSERT INTO logistics.orders (
    track_number, sender_id, recipient_id, cargo_type, acceptor_id,
    origin_point_id, dest_point_id, created_at, weight_kg, length_cm, width_cm, height_cm
)
SELECT :'tag', :'client_id', recipient_id, cargo_type, acceptor_id,
       origin_point_id, dest_point_id, LOCALTIMESTAMP, weight_kg, length_cm, width_cm, height_cm
FROM logistics.orders WHERE order_id = 2000152
RETURNING order_id \gset

INSERT INTO logistics.trips (
    route_code, vehicle_id, driver_code, send_worker_id,
    plan_depart_at, plan_arrive_at, remaining_capacity
)
SELECT t.route_code, t.vehicle_id, t.driver_code, t.send_worker_id,
       LOCALTIMESTAMP, LOCALTIMESTAMP + interval '1 hour', v.load_kg - o.weight_kg
FROM logistics.trips AS t
JOIN logistics.vehicles AS v USING (vehicle_id)
JOIN logistics.orders AS o ON o.order_id = :'order_id'::bigint
WHERE t.trip_number = 10
RETURNING trip_number \gset

INSERT INTO logistics.ordertrips (order_id, trip_number) VALUES (:'order_id', :'trip_number');
COMMIT;
SELECT :'order_id', :'trip_number';
SQL
)
IFS='|' read -r order_id trip_id <<< "$ids"

trip_query="SELECT t.trip_number, t.depart_at IS NOT NULL AS dispatched, o.order_id, o.track_number
    FROM logistics.trips AS t
    JOIN logistics.ordertrips AS ot USING (trip_number)
    JOIN logistics.orders AS o USING (order_id)
    WHERE t.trip_number = $trip_id AND o.order_id = $order_id"
wait_for office "SELECT EXISTS ($trip_query)"
[[ $(db moscow -Atc "SELECT NOT EXISTS (SELECT FROM logistics.trips WHERE trip_number = $trip_id) AND NOT EXISTS (SELECT FROM logistics.orders WHERE order_id = $order_id)") == t ]]
printf 'До отгрузки. ЦО видит рейс и состав. Москва возвращает 0 строк.\n'
db office -c "$trip_query"
db moscow -c "$trip_query"

db tver -qc "UPDATE logistics.trips SET depart_at = LOCALTIMESTAMP WHERE trip_number = $trip_id"
for node in office moscow; do
    wait_for "$node" "SELECT EXISTS (SELECT FROM ($trip_query) AS trip WHERE dispatched)"
done
printf 'После отгрузки. Москва получила рейс, заказ и строку состава.\n'
db moscow -c "$trip_query"

cleanup
trap - EXIT
for node in office moscow tver; do
    wait_for "$node" "SELECT NOT EXISTS (SELECT FROM logistics.trips WHERE trip_number = $trip_id) AND
        NOT EXISTS (SELECT FROM logistics.orders WHERE order_id = $order_id) AND
        NOT EXISTS (SELECT FROM logistics.ordertrips WHERE trip_number = $trip_id) AND
        NOT EXISTS (SELECT FROM logistics.clients WHERE client_id = $client_id) AND
        NOT EXISTS (SELECT FROM logistics.clients WHERE client_id = $moscow_client_id) AND
        NOT EXISTS (SELECT FROM logistics.cargotypes WHERE type_code = '$tag')"
done
printf '\nПроверка завершена. Проверочные строки удалены на всех узлах.\n'
