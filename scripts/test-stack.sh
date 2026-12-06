# Shared by e2e.sh and perf.sh. Each suite owns a separate loopback-only
# PostgreSQL cluster and standalone Node.js build under .spliit-tests/.
stack_dir="$PWD/.spliit-tests/$suite"
db_dir="$stack_dir/postgres-data"
build_dir=".spliit-tests/$suite/build"

postgres_bin() {
  local candidate
  if [[ -n "${POSTGRES_BIN:-}" ]]; then
    candidate="$POSTGRES_BIN"
  elif command -v pg_ctl >/dev/null; then
    candidate="$(dirname "$(command -v pg_ctl)")"
  elif command -v pg_config >/dev/null && [[ -x "$(pg_config --bindir)/pg_ctl" ]]; then
    candidate="$(pg_config --bindir)"
  else
    for candidate in /usr/lib/postgresql/*/bin; do
      [[ -x "$candidate/pg_ctl" ]] && break
    done
  fi
  if [[ ! -x "$candidate/pg_ctl" || ! -x "$candidate/initdb" || ! -x "$candidate/createdb" ]]; then
    echo 'Install the PostgreSQL server tools or set POSTGRES_BIN to their bin directory.' >&2
    return 1
  fi
  printf '%s\n' "$candidate"
}

process_start_time() {
  LC_ALL=C ps -p "$1" -o stat=,lstart= | awk '$1 !~ /^Z/ { $1 = ""; sub(/^ +/, ""); print }'
}

app_is_running() {
  [[ -f "$stack_dir/app.pid" ]] || return 1
  local pid started
  read -r pid started < "$stack_dir/app.pid"
  [[ "$pid" =~ ^[1-9][0-9]*$ && -n "$started" && "$(process_start_time "$pid")" == "$started" ]]
}

stack_down() {
  if app_is_running; then
    local pid unused
    read -r pid unused < "$stack_dir/app.pid"
    kill "$pid" 2>/dev/null || true
    for attempt in {1..15}; do
      app_is_running || break
      sleep 1
    done
    if app_is_running; then
      echo "The $suite app is still running." >&2
      return 1
    fi
  fi
  if [[ -f "$db_dir/PG_VERSION" ]]; then
    local postgres
    postgres="$(postgres_bin)" || return 1
    if "$postgres/pg_ctl" -D "$db_dir" status >/dev/null 2>&1; then
      "$postgres/pg_ctl" -D "$db_dir" -m fast -w stop || return 1
    fi
  fi
  rm -f -- "$stack_dir/app.pid" "$stack_dir/db-password" "$stack_dir/db-port"
  rm -rf -- "$db_dir" "$stack_dir/receipts"
}

stack_logs() {
  local component
  for component in postgres build app; do
    if [[ -f "$stack_dir/$component.log" ]]; then
      printf '\n%s\n' "--- $component ---"
      cat "$stack_dir/$component.log"
    fi
  done
}

database_url() {
  local password port
  password="$(cat "$stack_dir/db-password")" || return 1
  port="$(cat "$stack_dir/db-port")" || return 1
  printf 'postgresql://spliit_test:%s@127.0.0.1:%s/spliit_%s\n' "$password" "$port" "$suite"
}

stack_up() (
  set -e
  umask 077
  local port
  for port in "$app_port" "$db_port"; do
    if [[ ! "$port" =~ ^[1-9][0-9]{0,4}$ ]] || ((port > 65535)); then
      echo 'Test database and app ports must be between 1 and 65535.' >&2
      exit 1
    fi
  done
  local postgres
  postgres="$(postgres_bin)"
  stack_down
  mkdir -p -- "$stack_dir"
  trap 'status=$?; if ((status != 0)); then stack_logs; stack_down || true; fi' EXIT
  if [[ "$app_port" == "$db_port" ]]; then
    echo 'Choose different ports for the test app and PostgreSQL.' >&2
    exit 1
  fi
  node -e '
    const probe = require("node:net").createServer()
    probe.listen(Number(process.argv[1]), "127.0.0.1", () => probe.close())
  ' "$app_port"

  local password
  password="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')"
  printf '%s\n' "$password" > "$stack_dir/db-password"
  printf '%s\n' "$db_port" > "$stack_dir/db-port"
  "$postgres/initdb" -D "$db_dir" --username=spliit_test --auth=scram-sha-256 \
    --pwfile="$stack_dir/db-password" --encoding=UTF8 --no-locale > "$stack_dir/postgres.log" 2>&1
  "$postgres/pg_ctl" -D "$db_dir" -l "$stack_dir/postgres.log" -w start \
    -o "-h 127.0.0.1 -p $db_port -k '' -c fsync=off -c synchronous_commit=off -c full_page_writes=off"
  PGPASSWORD="$password" "$postgres/createdb" -h 127.0.0.1 -p "$db_port" -U spliit_test "spliit_$suite"

  export POSTGRES_PRISMA_URL
  POSTGRES_PRISMA_URL="$(database_url)"
  export POSTGRES_URL_NON_POOLING="$POSTGRES_PRISMA_URL"
  export BASE_URL="http://127.0.0.1:$app_port" NEXT_PUBLIC_BASE_URL="http://127.0.0.1:$app_port"
  export SPLIIT_ADMIN_USERNAME=admin SPLIIT_ADMIN_PASSWORD=spliit-e2e-administration-only
  export DEFAULT_CURRENCY_CODE=USD ENABLE_GROUP_DELETION=false
  export ENABLE_EXPENSE_DOCUMENTS=false NEXT_PUBLIC_ENABLE_EXPENSE_DOCUMENTS=false
  export ENABLE_RECEIPT_EXTRACT=false NEXT_PUBLIC_ENABLE_RECEIPT_EXTRACT=false
  export ENABLE_CATEGORY_EXTRACT=false NEXT_PUBLIC_ENABLE_CATEGORY_EXTRACT=false
  export EXPENSE_DOCUMENTS_DIR="$stack_dir/receipts" ANALYTICS_PROVIDER=
  export NEXT_TELEMETRY_DISABLED=1 PERF_INSTRUMENTATION="$instrumentation"
  export SPLIIT_TEST_BUILD_DIR="$build_dir"

  npx prisma migrate deploy
  if [[ "$skip_build" != 1 ]]; then
    npx prisma generate
    printf '{"extends":"../../tsconfig.json"}\n' > "$stack_dir/tsconfig.json"
    npm run build > "$stack_dir/build.log" 2>&1
  fi

  local server="$build_dir/standalone/server.js"
  if [[ ! -f "$server" ]]; then
    echo "No build exists for $suite. Start it with the build enabled." >&2
    exit 1
  fi
  HOSTNAME=127.0.0.1 PORT="$app_port" nohup node "$server" > "$stack_dir/app.log" 2>&1 </dev/null &
  local pid=$!
  printf '%s %s\n' "$pid" "$(process_start_time "$pid")" > "$stack_dir/app.pid"

  for attempt in {1..60}; do
    app_is_running || exit 1
    if curl --silent --fail --max-time 2 "$BASE_URL/api/health/readiness" >/dev/null; then
      return 0
    fi
    sleep 1
  done
  echo "Timed out waiting for the $suite app." >&2
  exit 1
)
