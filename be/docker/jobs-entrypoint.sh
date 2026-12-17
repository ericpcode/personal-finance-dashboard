#!/bin/sh
# Entrypoint of the jobs image: runs one scheduled job from a closed list.
#
#   docker compose run --rm jobs sync-all [--force]
#
# Only these names are accepted, so the container can't be asked to run
# anything else (no shell, no other script). Extra arguments go to the job.
# backup-tokens is deliberately not here: it backs up the Plaid token files,
# which exist only on the owner's PC (docs/DATABASE.md, "Where Plaid tokens
# live"). An unknown name is never echoed back.
set -eu

job="${1:-}"
if [ "$#" -gt 0 ]; then shift; fi

case "$job" in
  sync-all) script=syncAll ;;
  backup-db) script=backupDb ;;
  backup-offsite) script=backupOffsite ;;
  alerts-check-stale) script=alertsCheckStale ;;
  jobs-runner) script=jobsRunner ;;
  *)
    echo "jobs: unknown job (use sync-all, backup-db, backup-offsite, alerts-check-stale, or jobs-runner)" >&2
    exit 2
    ;;
esac

# WORKDIR is /app, so this is /app/dist/scripts/<name>.js.
exec node "dist/scripts/${script}.js" "$@"
