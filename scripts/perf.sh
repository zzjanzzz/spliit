#!/usr/bin/env bash
# Build, start, seed and benchmark an isolated Node.js and PostgreSQL stack.
set -euo pipefail
cd "$(dirname "$0")/.."

suite=perf
app_port="${PERF_HOST_PORT:-3100}"
db_port="${PERF_DB_PORT:-55432}"
skip_build="${PERF_SKIP_BUILD:-0}"
instrumentation=1
export PERF_BASE_URL="${PERF_BASE_URL:-http://127.0.0.1:$app_port}"
source scripts/test-stack.sh

seed() {
  local postgres
  postgres="$(postgres_bin)"
  "$postgres/pg_ctl" -D "$db_dir" status >/dev/null
  local url
  url="$(database_url)"
  PERF_DATABASE_URL="$url" npx tsx perf/seed.ts
}

case "${1:-all}" in
up) stack_up ;;
down) stack_down ;;
logs) stack_logs ;;
seed) seed ;;
bench)
  shift
  npx tsx perf/run.ts "$@"
  ;;
all)
  if [[ $# -gt 0 ]]; then shift; fi
  stack_up
  trap 'status=$?; if ((status != 0)); then stack_logs; fi; stack_down' EXIT
  seed
  npx tsx perf/run.ts "$@"
  ;;
*)
  echo "usage: $0 [all|up|seed|bench|down|logs]" >&2
  exit 2
  ;;
esac
