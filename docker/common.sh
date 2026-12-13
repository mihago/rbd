#!/usr/bin/env bash

export PGUSER="$POSTGRES_USER" PGDATABASE="$POSTGRES_DB" PGPASSWORD="$POSTGRES_PASSWORD"
export PGCONNECT_TIMEOUT=5 PGCLIENTENCODING=UTF8

db() {
    local node=$1
    shift
    psql -X -v ON_ERROR_STOP=1 -h "$node" "$@"
}

wait_for() {
    local node=$1 query=$2 attempt
    for ((attempt = 0; attempt < 60; attempt++)); do
        if [[ $(db "$node" -Atc "$query") == t ]]; then
            return 0
        fi
        sleep 1
    done
    printf 'Тайм-аут ожидания на %s. Запрос: %s\n' "$node" "$query" >&2
    return 1
}
