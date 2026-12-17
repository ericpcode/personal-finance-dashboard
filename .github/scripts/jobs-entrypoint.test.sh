#!/usr/bin/env bash
# Tests for be/docker/jobs-entrypoint.sh with a stand-in `node` (no Docker, no
# network, nothing real runs). Run: bash .github/scripts/jobs-entrypoint.test.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENTRYPOINT="$HERE/../../be/docker/jobs-entrypoint.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/bin" "$WORK/cwd"
# A node that records how it was called, and exits with $STUB_EXIT.
cat >"$WORK/bin/node" <<'STUB'
#!/bin/sh
echo "$@" >"$STUB_LOG"
exit "${STUB_EXIT:-0}"
STUB
chmod +x "$WORK/bin/node"

failures=0
checks=0

# run <args...>: sets $code, $out (stdout+stderr), $called (node's arguments).
run() {
  rm -f "$WORK/called"
  out="$(cd "$WORK/cwd" && PATH="$WORK/bin:$PATH" STUB_LOG="$WORK/called" sh "$ENTRYPOINT" "$@" 2>&1)"
  code=$?
  called="$(cat "$WORK/called" 2>/dev/null || true)"
}

# check <name> <expected exit> <expected node args, or "-" for none>
check() {
  local name="$1" want_code="$2" want_called="$3"
  checks=$((checks + 1))
  if [ "$code" -ne "$want_code" ]; then
    failures=$((failures + 1)); echo "FAIL: $name: exit $code, expected $want_code ($out)"; return
  fi
  if [ "$want_called" = "-" ]; then
    [ -z "$called" ] || { failures=$((failures + 1)); echo "FAIL: $name: node was called with: $called"; return; }
  elif [ "$called" != "$want_called" ]; then
    failures=$((failures + 1)); echo "FAIL: $name: node got '$called', expected '$want_called'"; return
  fi
}

run sync-all;                          check 'sync-all' 0 'dist/scripts/syncAll.js'
run backup-db;                         check 'backup-db' 0 'dist/scripts/backupDb.js'
run backup-offsite;                    check 'backup-offsite' 0 'dist/scripts/backupOffsite.js'
run alerts-check-stale;                check 'alerts-check-stale' 0 'dist/scripts/alertsCheckStale.js'
run jobs-runner --show;                check 'jobs-runner with an argument' 0 'dist/scripts/jobsRunner.js --show'
run sync-all --force;                  check 'extra arguments are passed on' 0 'dist/scripts/syncAll.js --force'
run backup-db --keep 3 --force;        check 'several arguments, in order' 0 'dist/scripts/backupDb.js --keep 3 --force'

STUB_EXIT=7 run sync-all;              check "the job's exit code is the container's" 7 'dist/scripts/syncAll.js'

# Everything else is refused with exit 2 and node is never started. The whole
# output must be exactly the fixed message, so the typed name is never echoed.
FIXED='jobs: unknown job (use sync-all, backup-db, backup-offsite, alerts-check-stale, or jobs-runner)'
refuse() {
  run "$@"
  check "refuses: ${*:-no arguments}" 2 -
  checks=$((checks + 1))
  [ "$out" = "$FIXED" ] || { failures=$((failures + 1)); echo "FAIL: not exactly the fixed message for: ${*:-no arguments}: $out"; }
}
refuse                                   # no job at all
refuse backup-tokens                     # PC only: its files do not exist here
refuse restore-tokens
refuse backup-offsite-now
refuse offsite
refuse rclone
refuse sh
refuse node
refuse '../scripts/syncAll'
refuse 'sync-all;id'
refuse 'sync-all && id'
refuse '$(id)'
refuse '`id`'
refuse 'SYNC-ALL'
refuse ' sync-all'
refuse 'sync-all '
refuse -c
refuse --help
refuse ''
refuse 'SECRET_JOB_NAME'

echo "$((checks - failures)) of $checks checks passed."
[ "$failures" -eq 0 ]
