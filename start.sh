#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname "${BASH_SOURCE[0]}")"

if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
    printf 'Install Docker with Docker Compose v2 before running this script.\n' >&2
    exit 1
fi
if ! docker version --format '{{.Server.Version}}' >/dev/null 2>&1; then
    printf 'Start Docker Desktop or Docker Engine and run this script again.\n' >&2
    exit 1
fi

umask 077
local_dir=portal/.local
login_file=$local_dir/demo-logins.json
scratch=$local_dir/start-sh.lock
mkdir -p "$local_dir"
if ! mkdir "$scratch"; then
    printf 'Could not acquire the startup lock at %s.\n' "$scratch" >&2
    exit 1
fi
cleanup() {
    rm -f "$scratch/key" "$scratch/staff.env" "$scratch/admin.env" "$scratch/demo-logins.json"
    rmdir "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

new_secret() {
    od -A n -N 32 -t x1 -v /dev/urandom | tr -d '[:space:]'
}

get_or_create_key() {
    local path=$1 key
    if [[ ! -f $path ]]; then
        new_secret > "$scratch/key" || return 1
        mv "$scratch/key" "$path" || return 1
    fi
    key=$(< "$path")
    key=${key%$'\r'}
    if [[ ! $key =~ ^[0-9a-f]{64}$ ]]; then
        printf 'Invalid bootstrap key in %s.\n' "$path" >&2
        return 1
    fi
    printf '%s' "$key"
}

portal_node() {
    docker compose run --rm --no-deps -T --entrypoint node portal-accounts "$@"
}

# Keep the script usable with explicit demo accounts as well as generated ones.
read_configured_logins() {
    local configured previous='[]'
    configured=$(< demo-accounts.json)
    if [[ -f $login_file ]]; then
        previous=$(< "$login_file")
    fi
    local bom=$'\xEF\xBB\xBF'
    printf '[%s,%s]' "${configured#"$bom"}" "${previous#"$bom"}" | portal_node -e '
        let configured, previous;
        try {
            [configured, previous] = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
        } catch {
            throw new Error("Invalid demo account configuration or local login file.");
        }
        const key = account => account.role + ":" + account.login;
        const passwords = new Map(previous.map(account => [key(account), account.password]));
        const accounts = configured.map(account => ({
            ...account, password: passwords.get(key(account)) ?? account.password,
        }));
        const admin = accounts.find(account => key(account) === "admin:admin");
        console.log(JSON.stringify(accounts.filter(account => account.role !== "admin")));
        process.stdout.write(admin?.password ?? "");
    '
}

if [[ ! -f portal/.env.staff.local ]]; then
    staff_password=$(new_secret)
    printf "PORTAL_STAFF_DB_PASSWORD='%s'\n" "$staff_password" > "$scratch/staff.env"
    mv "$scratch/staff.env" portal/.env.staff.local
fi

printf 'Building the PostgreSQL and portal images...\n'
docker compose build office portal-office

configured_admin_password=
if [[ -f demo-accounts.json ]]; then
    configured_logins=$(read_configured_logins)
    seed_input=${configured_logins%%$'\n'*}
    if [[ $configured_logins == *$'\n'* ]]; then
        configured_admin_password=${configured_logins#*$'\n'}
    fi
else
    seed_input=$(get_or_create_key "$local_dir/bootstrap-seed")
fi

admin_password=
if [[ ! -f portal/.env.admin.local ]]; then
    admin_password_file=$local_dir/bootstrap-admin-password
    admin_env=$local_dir/bootstrap-admin.env
    if [[ -f $admin_password_file ]]; then
        admin_password=$(< "$admin_password_file")
        admin_password=${admin_password%$'\r'}
    elif [[ -f demo-accounts.json ]]; then
        admin_password=$configured_admin_password
        if [[ -z $admin_password ]]; then
            printf 'Set the demo admin password in demo-accounts.json.\n' >&2
            exit 1
        fi
        printf '%s' "$admin_password" > "$scratch/key"
        mv "$scratch/key" "$admin_password_file"
    else
        admin_password=$(get_or_create_key "$admin_password_file")
    fi
    if [[ ! -f $admin_env ]]; then
        printf '%s\n' "$admin_password" |
            docker compose run --rm --no-deps -T portal-accounts admin-env admin > "$scratch/admin.env"
        mv "$scratch/admin.env" "$admin_env"
    fi
fi

printf 'Starting PostgreSQL and setting up replication, t2 data and portal permissions...\n'
docker compose up -d --wait --wait-timeout 120 --no-build office moscow tver
docker compose run --rm --no-deps -T setup
docker compose run --rm --no-deps -T setup bash /lab/setup-portal.sh

printf 'Preparing demo logins...\n'
encoded_logins=$(printf '%s\n' "$seed_input" | docker compose run --rm --no-deps -T portal-accounts seed-demo)
printf '%s\n%s' "$encoded_logins" "$admin_password" | portal_node -e '
    const input = require("node:fs").readFileSync(0, "utf8");
    const separator = input.indexOf("\n");
    const logins = JSON.parse(Buffer.from(input.slice(0, separator), "base64").toString("utf8"));
    const password = input.slice(separator + 1);
    if (password) logins.unshift({node: "office", role: "admin", login: "admin", password});
    console.log(JSON.stringify(logins, null, 2));
' > "$scratch/demo-logins.json"

docker compose up -d --wait --wait-timeout 120 --no-deps --no-build portal-office portal-moscow portal-tver

mv "$scratch/demo-logins.json" "$login_file"
printf 'Central office  http://127.0.0.1:18080/\n'
printf 'Moscow          http://127.0.0.1:18081/\n'
printf 'Tver            http://127.0.0.1:18082/\n'
printf 'Demo logins     %s/%s\n' "$PWD" "$login_file"
