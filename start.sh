#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname "${BASH_SOURCE[0]}")"

docker compose build office portal-office
docker compose up -d --wait --wait-timeout 120 --no-build office moscow tver
docker compose run --rm --no-deps -T setup
docker compose run --rm --no-deps -T setup bash /lab/setup-portal.sh
docker compose run --rm --no-deps -T portal-accounts seed-demo
docker compose up -d --wait --wait-timeout 120 --no-build --no-deps portal-office portal-moscow portal-tver
