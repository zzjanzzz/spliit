#!/usr/bin/env bash
# Build, start, test and clean up an isolated Node.js and PostgreSQL stack.
set -euo pipefail
cd "$(dirname "$0")/.."

suite=e2e
app_port="${E2E_HOST_PORT:-3000}"
db_port="${E2E_DB_PORT:-55431}"
skip_build="${E2E_SKIP_BUILD:-0}"
instrumentation=0
export E2E_BASE_URL="${E2E_BASE_URL:-http://127.0.0.1:$app_port}"
source scripts/test-stack.sh

case "${1:-all}" in
up) stack_up ;;
down) stack_down ;;
logs) stack_logs ;;
test)
  shift
  npx playwright test "$@"
  ;;
all)
  if [[ $# -gt 0 ]]; then shift; fi
  stack_up
  trap 'status=$?; if ((status != 0)); then stack_logs; fi; stack_down' EXIT
  npx playwright test "$@"
  ;;
*)
  echo "usage: $0 [all|up|test|down|logs]" >&2
  exit 2
  ;;
esac
