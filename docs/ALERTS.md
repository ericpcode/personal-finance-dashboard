# Alerts

Discord alerts for the jobs that run on their own (`sync:all` and the backup scripts). Every alert has a **severity** that says how soon to act, and fixed text, so an alert can never carry data.

## Rules

- **Fixed text and counts only.** Each alert is an entry in a closed catalog (`be/src/alerts/catalog.ts`) with a stable id, a severity, a fixed title and a fixed hint. The only variable parts are whole-number counts (and one closed word for the backup kind). There is no way to pass a string in, so no institution or account names, merchants, amounts, error messages, URLs, or tokens can reach a message or a log.
- **The webhook URL is never logged** or printed (it holds a secret token). If a setting is invalid it is ignored, and only the variable's name is printed.
- **Alerts never change a job's outcome.** A failed send prints `alert could not be sent (details hidden)` and the job's exit code stays as it was.
- **Each alert id is sent at most once per run.** There is no memory between runs: a problem that is still there tomorrow alerts again on the next run, on purpose.

## Severities

| Severity | Meaning              | Color  |
| -------- | -------------------- | ------ |
| P1       | Act today            | red    |
| P2       | Act in a day or two  | orange |
| P3       | Look this week       | yellow |
| P4       | Info, off by default | grey   |

A single failed backup is P2. It becomes P1 only through `backup_stale` (no successful backup in over 14 days).

## Catalog

"Raised by" says what sends it today. The alerts marked **later** are in the catalog (so they can be tested with `alerts:test`) but are raised by the staleness check, which is a separate change.

| Id                             | Severity | Raised by              | Trigger                                                                                                                              | What to do                                                                                |
| ------------------------------ | -------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `backup_stale`                 | P1       | later: staleness check | No successful database or tokens backup in more than 14 days (from the timestamps in the backup file names)                          | Run `npm run backup:db` and `npm run backup:tokens`, then check the scheduled backup task |
| `sync_total_failure`           | P1       | `sync:all`             | Exit 2 for any reason except an unreachable database: bad configuration, the sync could not start, or no institution could be synced | Run `npm run sync:plaid` by hand to see which step fails; check the configuration         |
| `database_unreachable`         | P1       | `sync:all`             | `sync:all` could not connect to the database (exit 2)                                                                                | Check that the database is up and `DATABASE_URL` is right                                 |
| `backup_db_failed`             | P2       | `backup:db`            | The database backup failed for any reason, including a crash before any work started                                                 | Run `npm run backup:db` by hand to see the error; Docker must be running                  |
| `backup_tokens_failed`         | P2       | `backup:tokens`        | The token backup failed for any reason                                                                                               | Run `npm run backup:tokens` by hand                                                       |
| `sync_partial_failure`         | P2       | `sync:all`             | At least one institution failed to sync in this run                                                                                  | Run `npm run sync:plaid` by hand to see which                                             |
| `plaid_item_needs_attention`   | P2       | `sync:all`             | One or more items are in `login_required` or `error` status                                                                          | Re-link the institution. It alerts every run until fixed                                  |
| `sync_stale`                   | P2       | later: staleness check | No successful sync in over 36 hours                                                                                                  | Check the scheduled task; run `npm run sync:all` by hand                                  |
| `classify_errors`              | P2       | `sync:all`             | Classification failed, or invalid rules were skipped                                                                                 | Run `npm run classify:run` by hand; check the rules in the database                       |
| `sync_succeeded_after_retries` | P3       | `sync:all`             | Every institution synced, but only after retries                                                                                     | Nothing, unless it keeps happening                                                        |
| `storage_nearing_limit`        | P3       | later: staleness check | Database size is at 80% or more of `STORAGE_LIMIT_MB`                                                                                | Check storage in the Neon console                                                         |
| `plaid_item_limit_near`        | P3       | later: staleness check | Linked items are at 80% or more of `PLAID_ITEM_LIMIT`                                                                                | Check your Plaid plan before linking more                                                 |
| `run_summary`                  | P4       | `sync:all`             | After a run that got as far as classifying, if `ALERT_SEND_SUMMARY=true`                                                             | Nothing: counts only                                                                      |

How `sync:all` picks alerts (exit codes are unchanged, see [DATABASE.md](DATABASE.md#10-scheduled-sync)):

- Database unreachable: `database_unreachable`.
- Exit 2 otherwise: `sync_total_failure`, plus `plaid_item_needs_attention` if any item needs attention.
- Exit 1 or 0: `sync_partial_failure` if an institution failed in this run; `plaid_item_needs_attention` if items are stuck (so one stuck login does not also raise a partial failure); `classify_errors` if classification failed or skipped invalid rules; `sync_succeeded_after_retries` if everything synced but needed retries; then `run_summary`.

## What a message looks like

Discord shows an embed. The title starts with the severity, the color depends on it, and the fields are fixed labels with counts:

```text
[P2] Sync finished with failures
Some institutions did not sync. Run npm run sync:plaid by hand to see which.
Institutions failing: 1    Institutions total: 4    Retries: 2
footer: sync_partial_failure
```

The console line for the same event, printed by the job:

```text
[P2] sync_partial_failure: Sync finished with failures (Institutions failing: 1, Institutions total: 4, Retries: 2) - alert sent
```

Only P1 mentions anyone (see `DISCORD_P1_MENTION`). Everything else sends with mentions switched off.

## Settings

Put these in `be/.env` (never commit them). All are optional. With no webhook set, alerts print their console line with `alert not configured` and do nothing else.

| Variable                 | Meaning                                                                                                                                                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DISCORD_WEBHOOK_URL`    | The main webhook, used for every severity. Must be an `https://` URL on `discord.com` or `discordapp.com` under `/api/webhooks/` (no port, no embedded login). `loadEnv` rejects a bad one for `sync:all` and the server; the alert code itself ignores a bad value |
| `DISCORD_WEBHOOK_URL_P1` | A separate channel for P1 only. Falls back to the main webhook. Same validation; an invalid value is ignored                                                                                                                                                        |
| `DISCORD_P1_MENTION`     | Your Discord user id (digits only, 17 to 20 of them). P1 pings it. An invalid value is ignored                                                                                                                                                                      |
| `ALERT_SEND_SUMMARY`     | `true` to send the P4 run summary. Anything else leaves it off                                                                                                                                                                                                      |

To get your user id: in Discord, turn on **Settings > Advanced > Developer Mode**, then right-click your name and choose **Copy User ID**. To make a webhook, open a private channel's **Edit Channel > Integrations > Webhooks > New Webhook** and copy the URL.

An invalid setting is ignored, and one line names it (never its value), for example `Alerts: DISCORD_WEBHOOK_URL_P1 ignored (not a valid value)`.

## Backup failures

`backup:db` and `backup:tokens` raise `backup_db_failed` and `backup_tokens_failed` when they fail for any reason. The alert is built from `process.env` on its own, so it still goes out when the failure is a bad setting (for example a missing `BACKUP_ENCRYPTION_KEY`). The script still prints its usual safe message and exits 1.

A script that is killed, or a computer that loses power mid-backup, cannot report itself. That gap is what `backup_stale` is for.

## Testing your webhook

```powershell
npm --prefix be run alerts:test -- --severity P2           # builds it and prints it; sends nothing
npm --prefix be run alerts:test -- --severity P2 --send    # posts one test message to your webhook
npm --prefix be run alerts:test -- --id backup_stale --send
```

Without `--send` it only prints the alert, and never the webhook. With `--send` it posts one message, marked "This is a test message", to the webhook for that severity (P1 uses `DISCORD_WEBHOOK_URL_P1` and pings you if `DISCORD_P1_MENTION` is set). `--severity` picks the first alert of that severity; `--id` picks an exact one. Exit codes: 0 done (or sent), 1 the send failed, 2 bad usage or no valid webhook for `--send`.

## Not built yet

The staleness check (`backup_stale`, `sync_stale`, `storage_nearing_limit`, `plaid_item_limit_near`) and its scheduled task come in a separate change. Until then those four are in the catalog but nothing raises them, and a scheduled job that never runs (the PC off, the task disabled) is not detected.
