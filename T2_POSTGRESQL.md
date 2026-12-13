# Создание, заполнение и репликация БД логистической компании

Учебный стенд проверен 23 ноября 2026 года на PostgreSQL 17.9 в Docker Desktop. В нём работают центральный офис и два логистических пункта. Состав данных и направления обмена взяты из t0 и t1. Порядок разделов соответствует отчёту t‑2. Хронология запусков и точные SQL-команды подписок приведены в [журнале выполненных команд](T2_COMMAND_LOG.md).

## 1. Создание баз данных

| Узел | Сервис Compose | Адрес с хоста | Имя БД | Том |
| --- | --- | --- | --- | --- |
| Центральный офис | `office` | `127.0.0.1:15432` | `logistics` | `office-data` |
| Москва, пункт 1 | `moscow` | `127.0.0.1:15433` | `logistics` | `moscow-data` |
| Тверь, пункт 2 | `tver` | `127.0.0.1:15434` | `logistics` | `tver-data` |

В сети Compose узлы соединяются по именам сервисов на порту `5432`. Учебный пользователь для подключения с хоста — `postgres`, пароль по умолчанию — `logistics_local`. Для обмена используется отдельная роль `logistics_repl`. Начальные пароли задаются через `RBD_DB_PASSWORD` и `RBD_REPLICATION_PASSWORD` или берутся из [compose.yaml](compose.yaml).

На хосте Windows команды выполнялись из `C:\Users\mihag\rbd` в PowerShell. Для запуска Docker Desktop и проверки Linux-движка использовались эти команды.

```powershell
Start-Process -FilePath 'C:\Program Files\Docker\Docker\Docker Desktop.exe' -WindowStyle Hidden
docker version --format '{{.Server.Version}} {{.Server.Os}}'
docker compose version
```

Для всех трёх узлов и служебного контейнера `setup` используется один [Dockerfile](Dockerfile) на базе `postgres:17-alpine`. Он копирует оба исходных SQL-файла и сценарии в `/lab`, а также регистрирует сценарий инициализации нового тома в `/docker-entrypoint-initdb.d/`. Параметры сервера, в том числе `wal_level=logical`, `max_replication_slots=12` и `max_wal_senders=12`, заданы в Compose.

```powershell
docker compose config --quiet
docker compose build office
docker compose up -d --wait office moscow tver
docker compose ps

foreach ($dbNode in 'office','moscow','tver') {
    docker compose exec -T $dbNode psql -X -v ON_ERROR_STOP=1 -U postgres -d logistics -c "SELECT version(), current_setting('wal_level') AS wal_level, (SELECT count(*) FROM logistics.logisticspoints) AS points, (SELECT count(*) FROM logistics.orders) AS orders;"
}
```

На каждом узле [init-node.sh](docker/init-node.sh) применяет первый блок [t-2_logistics.sql](t-2_logistics.sql). Он создаёт схему `logistics`, 16 таблиц и расширение `btree_gist`. Затем сценарий применяет [t-2_logistics_id_ranges.sql](t-2_logistics_id_ranges.sql), подставляя границы узла для Москвы и Твери. По тем же диапазонам настроена последовательность `Trips.trip_number`, так как рейсы создаются в пунктах отправления. Перед загрузкой на каждом узле запрос показал `wal_level = logical`, 0 логистических пунктов и 0 заказов.

| Узел | Минимальный автоматический ID | Максимальный автоматический ID |
| --- | ---: | ---: |
| ЦО | 4 000 000 | 999 999 999 999 |
| Москва | 1 000 000 000 001 | 1 999 999 999 999 |
| Тверь | 2 000 000 000 001 | 2 999 999 999 999 |

Диапазоны применяются к ключам клиентов, мест хранения, заказов, событий истории статусов и рейсов. Исходные учебные строки загружаются с явными ключами. Схемы и состояние последовательностей на PostgreSQL создаются локально на каждом узле. [Ограничения логической репликации PostgreSQL 17](https://www.postgresql.org/docs/17/logical-replication-restrictions.html)

## 2. Подготовка и загрузка данных

```powershell
docker compose run --rm --no-deps setup
```

Команда с хоста запускает [setup.sh](docker/setup.sh). Сценарий сначала создаёт подписки на трёх узлах, а затем на сервере `office` выполняет весь `t-2_logistics.sql` во временной базе `logistics_seed_*`.

[seed-cohort.sql](docker/seed-cohort.sql) выбирает Москву и Тверь, прямые маршруты между ними и заказы, доставка которых не проходит через Ярославль. Связанные строки истории статусов, состава рейсов и хранения отбираются по этим заказам. У рейса № 10 в выборке осталось 7 заказов. Остаток грузоподъёмности пересчитан до 4452,875 кг. Оба исходных SQL-файла сохранены в исходном виде.

Из временной базы сценарий выполняет `COPY (SELECT ...) TO STDOUT (FORMAT csv)`. На узле-владельце данных он выполняет `psql --single-transaction` со списком команд `\copy logistics.<таблица> FROM '<файл>' (FORMAT csv)`. Этап фиксируется вместе с порцией данных. Эту отметку получают подписчики, поэтому следующие вставки ждут появления нужных записей.

| Порядок | Куда загружались данные | Разделы исходного SQL и результат |
| ---: | --- | --- |
| 1 | ЦО | Разделы 2 и 3.1, справочники и кадрово-транспортные данные. 2 пункта, 2 маршрута, 8 типов грузов, 5 статусов, 2 типа автомобилей, 2 зоны, 24 работника, 36 водителей и 36 автомобилей. Перед этапом 2 проверено получение данных обоими пунктами. |
| 2 | Москва, затем Тверь | Разделы 3.2.1 и 3.2.2, по 24 клиента и 48 мест хранения. Клиентские карточки переданы всем узлам, места хранения консолидированы в ЦО. |
| 3 | Москва, затем Тверь | Разделы 3.3.1 и 3.3.2, 17 и 16 заказов, по 2 исходящих рейса и по 15 строк состава. ЦО получил все строки, пункты дополнительно получили уже отгруженные рейсы с заказами. |
| 4 | Москва, затем Тверь | Разделы 3.5.1 и 3.5.2, 43 и 34 события истории статусов, 25 и 23 записи о хранении. ЦО получил оба фрагмента. |

Временная база удаляется в конце сценария командой `dropdb -h office "$stage_db"`. В ней обрабатываются и строки третьего пункта. В постоянные базы попадает только выборка для двух пунктов, поэтому отдельные участки доставки через Ярославль из раздела 3.4 остаются во временном наборе.

## 3. Настройка экземпляров для репликации

### 3.1 Публикации

[publications.sql](docker/publications.sql) применяется при инициализации каждого узла. Публикации передают `INSERT`, `UPDATE` и `DELETE`.

| Публикация | Где создана | Данные и направление |
| --- | --- | --- |
| `pub_reference` | ЦО | Справочники, работники, водители, автомобили и служебные отметки загрузки передаются из ЦО в Москву и Тверь. |
| `pub_clients` | Москва и Тверь | Карточки клиентов и служебные отметки передаются из пункта в ЦО и во второй пункт. |
| `pub_operations` | Москва и Тверь | Места хранения, заказы, рейсы, составы, история статусов и хранение передаются из обоих пунктов в ЦО. |
| `pub_dispatched` | Москва и Тверь | Фильтры строк передают отгруженные рейсы, заказы и составы из пункта отправления в другой пункт. |

В пунктах `Trips` публикуется для получателя по условию `depart_at IS NOT NULL`. Отложенный триггер на `Trips` выставляет признак `dispatched` у связанных строк `Orders` и `OrderTrips` в той же транзакции. Публикация использует этот признак в фильтрах. Для этих трёх таблиц установлено `REPLICA IDENTITY FULL`, чтобы фильтры могли работать при `UPDATE` и `DELETE`. В схеме t1 справочники и места хранения предусмотрены как периодические снимки. В учебном стенде для них используются постоянные асинхронные подписки. [Фильтры строк в PostgreSQL 17](https://www.postgresql.org/docs/17/logical-replication-row-filter.html)

### 3.2 Роль и подключение

При первом старте на каждом узле создаётся роль `logistics_repl` с правами `LOGIN`, `REPLICATION`, `CONNECT` для базы `logistics`, `USAGE` для схем `logistics` и `logistics_setup` и `SELECT` для их таблиц. Для сетевых соединений используется правило `host all all all scram-sha-256`, которое добавил образ PostgreSQL. В параметрах подключения подписок используются имена сервисов и порт `5432`.

По таблице прав t1 клиентов регистрируют сотрудники логистических пунктов. ЦО получает карточки из Москвы и Твери по подпискам. [office-client-registration.sql](docker/office-client-registration.sql) блокирует локальный `INSERT` на ЦО триггером. Применение репликации идёт в режиме `replica`, в котором обычные триггеры отключены. [Архитектура логической репликации PostgreSQL 17](https://www.postgresql.org/docs/17/logical-replication-architecture.html)

### 3.3 Подписки

Сценарий создания подписок выполняет команды в порядке строк таблицы. Слот создаётся на публикующем узле. Имя слота включает оба узла, чтобы два подписчика одного сервера получили разные слоты.

| Где выполнен `CREATE SUBSCRIPTION` | Подписка | Публикующий узел и публикации | Слот на источнике |
| --- | --- | --- | --- |
| ЦО | `from_moscow` | `moscow`, `pub_clients, pub_operations` | `office_from_moscow` |
| ЦО | `from_tver` | `tver`, `pub_clients, pub_operations` | `office_from_tver` |
| Москва | `from_office` | `office`, `pub_reference` | `moscow_from_office` |
| Москва | `from_tver` | `tver`, `pub_clients, pub_dispatched` | `moscow_from_tver` |
| Тверь | `from_office` | `office`, `pub_reference` | `tver_from_office` |
| Тверь | `from_moscow` | `moscow`, `pub_clients, pub_dispatched` | `tver_from_moscow` |

Параметр `copy_data = false` задан потому, что на момент создания подписок базы пусты. Начальные `COPY` выполняются после настройки обмена. Параметр `origin = none` пропускает только локально созданные транзакции. Это исключает повторную рассылку принятой копии при двустороннем обмене. Для обновлений одной карточки клиента используется один узел за раз. Уникальность телефона и паспорта сохраняется на каждом узле. [CREATE SUBSCRIPTION в PostgreSQL 17](https://www.postgresql.org/docs/17/sql-createsubscription.html)

## 4. Проверка репликации

Команда на хосте запускает [verify.sh](docker/verify.sh). Он выполняет `psql` на указанных узлах и ждёт появления ожидаемых строк.

```powershell
docker compose run --rm --no-deps setup bash /lab/verify.sh
```

### 4.1 Начальное заполнение и консолидация

| Узел | Пункты | Клиенты | Места | Заказы | Рейсы | Строки состава | Статусы в истории | Записи хранения |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| ЦО | 2 | 48 | 96 | 33 | 4 | 30 | 77 | 48 |
| Москва | 2 | 48 | 48 | 25 | 3 | 23 | 43 | 25 |
| Тверь | 2 | 48 | 48 | 31 | 4 | 30 | 34 | 23 |

Контрольные выборки из конца исходного SQL выполнены после наполнения. В ЦО получены по 48 мест хранения и 17 московских и 16 тверских заказов. Рейс № 8 есть на всех трёх узлах. Запланированный рейс № 10 есть в Твери и ЦО.

```powershell
foreach ($dbNode in 'office','moscow','tver') {
    docker compose exec -T $dbNode psql -X -U postgres -d logistics -c "SELECT point_id, point_code FROM logistics.logisticspoints ORDER BY point_id;"
    docker compose exec -T $dbNode psql -X -U postgres -d logistics -c "SELECT trip_number, route_code FROM logistics.trips WHERE trip_number IN (8, 10) ORDER BY trip_number;"
}
docker compose exec -T office psql -X -U postgres -d logistics -c "SELECT point_id, count(*) FROM logistics.storageplaces GROUP BY point_id ORDER BY point_id;"
docker compose exec -T office psql -X -U postgres -d logistics -c "SELECT origin_point_id, count(*) FROM logistics.orders GROUP BY origin_point_id ORDER BY origin_point_id;"
```

### 4.2 Обновление справочника из ЦО

На ЦО выполнены `INSERT` и `UPDATE` для временного типа груза. Обе площадки получили строку и обновлённое описание «Проверка репликации». Сценарий выводит эти строки в терминал.

### 4.3 Регистрация клиентов

Локальный `INSERT` в таблицу клиентов на ЦО отклонён с кодом `42501`. Новая карточка из Москвы появилась в ЦО и Твери, а карточка из Твери — в ЦО и Москве. Обе вставки и отказ на ЦО проверены после обновления рабочего стенда и при развёртывании с чистыми томами.

### 4.4 Доставка накопленных изменений

На ЦО выполнен `ALTER SUBSCRIPTION from_tver DISABLE`. После остановки подписки в Твери добавлена тестовая карточка клиента с ID `2000000000001`. Она появилась в Москве, а ЦО вернул пустую выборку. После `ALTER SUBSCRIPTION from_tver ENABLE` ЦО получил ту же карточку.

### 4.5 Передача после отгрузки

В Твери создан пробный рейс из Твери в Москву, один заказ и одна строка состава. До отгрузки ЦО получил эти данные, а запрос по ключам в Москве вернул 0 строк. В Твери выполнен `UPDATE logistics.trips SET depart_at = LOCALTIMESTAMP WHERE trip_number = 2000000000001`. После этого Москва получила рейс, карточку заказа и связь заказа с рейсом. Проверочные строки удалены на источниках, а их удаление подтверждено запросами на всех узлах.

### 4.6 Состояние подписок после проверки

На каждом узле активны два входящих процесса применения и два исходящих слота. Все шесть подписок показали `apply_error_count = 0` и `sync_error_count = 0`. Повторный вызов `setup` пропустил все семь ранее загруженных этапов, контрольные количества сохранились.

```powershell
docker compose run --rm --no-deps setup

foreach ($dbNode in 'office','moscow','tver') {
    docker compose exec -T $dbNode psql -X -U postgres -d logistics -c "SELECT slot_name, active FROM pg_replication_slots ORDER BY slot_name;"
    docker compose exec -T $dbNode psql -X -U postgres -d logistics -c "SELECT subname, apply_error_count, sync_error_count FROM pg_stat_subscription_stats ORDER BY subname;"
}
docker compose ps
```

## Исправление при первом запуске

Первый запуск был выполнен через `docker compose up --build -d --wait office moscow tver`. При первой настройке две подписки на одном источнике попытались использовать слот с одинаковым именем. В пустых базах удалены три созданные пробные подписки. После указания отдельных имён слотов образ пересобран, а загрузка повторена.

```powershell
docker compose build office
docker compose up -d --wait office moscow tver
docker compose exec -T office psql -X -v ON_ERROR_STOP=1 -U postgres -d logistics -c 'DROP SUBSCRIPTION IF EXISTS from_moscow' -c 'DROP SUBSCRIPTION IF EXISTS from_tver'
docker compose exec -T moscow psql -X -v ON_ERROR_STOP=1 -U postgres -d logistics -c 'DROP SUBSCRIPTION IF EXISTS from_office'
docker compose run --rm --no-deps setup
```

Этот блок фиксирует диагностику первого запуска. Для сборки по исправленным файлам нужны команды из разделов 1 и 2.
