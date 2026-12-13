#requires -Version 5.1

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false

function Invoke-Compose {
    & docker compose @args
    if ($LASTEXITCODE -ne 0) {
        throw "Docker Compose failed (exit code $LASTEXITCODE)."
    }
}

function New-RandomSecret {
    $bytes = New-Object byte[] 32
    $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

function Get-LocalSecret([string] $Path) {
    if (Test-Path -LiteralPath $Path) {
        $secret = (Get-Content -LiteralPath $Path -Raw).Trim()
        if ($secret -cnotmatch '^[a-f0-9]{64}$') { throw "Invalid bootstrap key in $Path." }
        return $secret
    }
    $secret = New-RandomSecret
    Set-Content -LiteralPath $Path -Value $secret -Encoding ascii
    return $secret
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw 'Install Docker with Docker Compose v2 before running this script.'
}
& docker version --format '{{.Server.Version}}' 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw 'Start Docker Desktop or Docker Engine and run this script again.'
}

Push-Location -LiteralPath $PSScriptRoot
$startLock = $null
try {
    $localDir = Join-Path $PSScriptRoot 'portal/.local'
    New-Item -ItemType Directory -Force -Path $localDir | Out-Null
    $startLock = [System.IO.File]::Open((Join-Path $localDir 'start.lock'), 'OpenOrCreate', 'ReadWrite', 'None')

    $staffEnv = 'portal/.env.staff.local'
    if (-not (Test-Path -LiteralPath $staffEnv)) {
        $staffPassword = New-RandomSecret
        Set-Content -LiteralPath $staffEnv -Value "PORTAL_STAFF_DB_PASSWORD='$staffPassword'" -Encoding ascii
    }

    Write-Host 'Building the PostgreSQL and portal images...'
    Invoke-Compose build office portal-office

    $adminLogins = @()
    if (-not (Test-Path -LiteralPath 'portal/.env.admin.local')) {
        $adminPassword = Get-LocalSecret (Join-Path $localDir 'bootstrap-admin-password')
        $adminEnv = Join-Path $localDir 'bootstrap-admin.env'
        if (-not (Test-Path -LiteralPath $adminEnv)) {
            $config = $adminPassword | & docker compose run --rm --no-deps -T portal-accounts admin-env admin
            if ($LASTEXITCODE -ne 0) { throw 'Failed to prepare the demo administrator.' }
            Set-Content -LiteralPath $adminEnv -Value $config -Encoding ascii
        }
        $adminLogins = @([ordered]@{ node = 'office'; role = 'admin'; login = 'admin'; password = $adminPassword })
    }

    Write-Host 'Starting PostgreSQL and setting up replication, t2 data and portal permissions...'
    Invoke-Compose up -d --wait --wait-timeout 120 --no-build office moscow tver
    Invoke-Compose run --rm --no-deps -T setup
    Invoke-Compose run --rm --no-deps -T setup bash /lab/setup-portal.sh

    Write-Host 'Preparing demo logins...'
    $seed = Get-LocalSecret (Join-Path $localDir 'bootstrap-seed')
    $encodedLogins = $seed | & docker compose run --rm --no-deps -T portal-accounts seed-demo
    if ($LASTEXITCODE -ne 0) { throw 'Failed to prepare demo logins.' }
    $demoLogins = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encodedLogins)) | ConvertFrom-Json

    Invoke-Compose up -d --wait --wait-timeout 120 --no-deps --no-build portal-office portal-moscow portal-tver

    $loginFile = Join-Path $localDir 'demo-logins.json'
    ConvertTo-Json -InputObject ($adminLogins + @($demoLogins)) | Set-Content -LiteralPath $loginFile -Encoding utf8
    Write-Host 'Central office  http://127.0.0.1:18080/'
    Write-Host 'Moscow          http://127.0.0.1:18081/'
    Write-Host 'Tver            http://127.0.0.1:18082/'
    Write-Host "Demo logins     $loginFile"
} finally {
    if ($null -ne $startLock) { $startLock.Dispose() }
    Pop-Location
}
