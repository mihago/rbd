# Распределённая БД логистической системы

Учебный проект включает три базы PostgreSQL с логической репликацией и три экземпляра портала на React и Express. Данные и маршруты между Москвой и Тверью загружаются из SQL задания t2.

## Запуск после клонирования

**Windows.** Запустите Docker Desktop с контейнерами Linux. Выполните команду в PowerShell из корня клонированного репозитория.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1
```

Для запуска из PowerShell 7 подходит `pwsh -File ./start.ps1`.

**Linux и macOS.** Запустите Docker Engine на Linux или Docker Desktop на macOS. В Bash из корня клонированного репозитория выполните команду.

```bash
./start.sh
```

Для обоих способов требуется Docker Compose v2.24 или новее. Node.js и PostgreSQL запускаются в контейнерах. [Документация Docker Compose](https://docs.docker.com/compose/how-tos/environment-variables/set-environment-variables/#additional-information-1)

Скрипт собирает образы, поднимает три узла PostgreSQL, настраивает подписки и загружает учебные справочники, клиентов, заказы, рейсы и историю операций. Затем он настраивает права для кабинетов, создаёт учебные учётки и запускает портал на каждом узле.

| Узел | Портал | Кто входит | Порт PostgreSQL |
| --- | --- | --- | --- |
| Центральный офис | [127.0.0.1:18080](http://127.0.0.1:18080/) | Клиенты, водители, администратор, кадровый, транспортный и экономический отделы | `15432` |
| Москва | [127.0.0.1:18081](http://127.0.0.1:18081/) | Сотрудник пункта Москвы | `15433` |
| Тверь | [127.0.0.1:18082](http://127.0.0.1:18082/) | Сотрудник пункта Твери | `15434` |

Фиксированные логины и пароли для 55 учебных учёток на новом стенде лежат в [portal/demo-accounts.json](portal/demo-accounts.json). В таблицах входа PostgreSQL хранятся хеши паролей. Для ролей `point`, `hr`, `transport` и `economy` на странице входа выберите «Сотрудник».

Повторный запуск применяет настройки к существующим томам PostgreSQL и сохраняет заказы и пароли. Остановить контейнеры с сохранением данных можно командой `docker compose --profile portal stop`.

## Исходники

- [`portal/web`](portal/web) — React.
- [`portal/server`](portal/server) — Express и обращения к PostgreSQL.
- [`compose.yaml`](compose.yaml), [`Dockerfile`](Dockerfile) и [`portal/Dockerfile`](portal/Dockerfile) — образы и контейнеры трёх узлов.
- [`docker/schema.sql`](docker/schema.sql) и [`docker/setup.sh`](docker/setup.sh) — общая схема и поэтапная загрузка данных на три узла.

Устройство репликации описано в [T2_POSTGRESQL.md](T2_POSTGRESQL.md). О функциях кабинетов и управлении учётками см. [документацию портала](portal/README.md).
