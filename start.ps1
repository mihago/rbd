#requires -Version 5.1

$ErrorActionPreference = 'Stop'

function Invoke-Compose {
    docker compose @args
    if ($LASTEXITCODE -ne 0) { throw "Docker Compose failed (exit code $LASTEXITCODE)." }
}

Push-Location -LiteralPath $PSScriptRoot
try {
    Invoke-Compose build office portal-office
    Invoke-Compose up -d --wait --wait-timeout 120 --no-build office moscow tver
    Invoke-Compose run --rm --no-deps -T setup
    Invoke-Compose run --rm --no-deps -T setup bash /lab/setup-portal.sh
    Invoke-Compose run --rm --no-deps -T portal-accounts seed-demo
    Invoke-Compose up -d --wait --wait-timeout 120 --no-build --no-deps portal-office portal-moscow portal-tver
} finally {
    Pop-Location
}
