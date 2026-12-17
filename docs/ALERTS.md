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

"Raised by" says what sends it. `alerts:check-stale` is the staleness check (see below).

| Id                              | Severity | Raised by            | Trigger                                                                                                                              | What to do                                                                                |
| ------------------------------- | -------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `backup_stale`                  | P1       | `alerts:check-stale` | No successful database or tokens backup in more than 14 days (from the timestamps in the backup file names)                          | Run `npm run backup:db` and `npm run backup:tokens`, then check the scheduled backup task |
| `sync_total_failure`            | P1       | `sync:all`           | Exit 2 for any reason except an unreachable database: bad configuration, the sync could not start, or no institution could be synced | Run `npm run sync:plaid` by hand to see which step fails; check the configuration         |
| `database_unreachable`          | P1       | `sync:all`           | `sync:all` could not connect to the database (exit 2)                                                                                | Check that the database is up and `DATABASE_URL` is right                                 |
| `offsite_copy_too_old`          | P1       | `alerts:check-stale` | The newest offsite copy of an expected backup kind is more than 14 days old, or none is recorded (only when `OFFSITE_REMOTE` is set) | Run `npm run backup:offsite` by hand; see `docs/OFFSITE.md`                               |
| `backup_db_failed`              | P2       | `backup:db`          | The database backup failed for any reason, including a crash before any work started                                                 | Run `npm run backup:db` by hand to see the error; Docker must be running                  |
| `backup_tokens_failed`          | P2       | `backup:tokens`      | The token backup failed for any reason                                                                                               | Run `npm run backup:tokens` by hand                                                       |
| `offsite_upload_failed`         | P2       | `backup:offsite`     | The offsite copy failed for any reason, including an expired login                                                                   | Run `npm run backup:offsite` by hand to see the fixed message; see `docs/OFFSITE.md`      |
| `sync_partial_failure`          | P2       | `sync:all`           | At least one institution failed to sync in this run                                                                                  | Run `npm run sync:plaid` by hand to see which                                             |
| `plaid_item_needs_attention`    | P2       | `sync:all`           | One or more items are in `login_required` or `error` status                                                                          | Re-link the institution. It alerts every run until fixed                                  |
| `plaid_investments_unavailable` | P2       | `sync:all`           | An institution's investments call failed with `ADDITIONAL_CONSENT_REQUIRED` or a persistent item error (see below)                   |
| `sync_stale`                    | P2       | `alerts:check-stale` | No successful sync in over 36 hours                                                                                                  | Check the scheduled task; run `npm run sync:all` by hand                                  |
| `classify_errors`               | P2       | `sync:all`           | Classification failed, or invalid rules were skipped                                                                                 | Run `npm run classify:run` by hand; check the rules in the database                       |
| `sync_succeeded_after_retries`  | P3       | `sync:all`           | Every institution synced, but only after retries                                                                                     | Nothing, unless it keeps happening                                                        |
| `storage_nearing_limit`         | P3       | `alerts:check-stale` | Database size is at 80% or more of `STORAGE_LIMIT_MB`                                                                                | Check storage in the Neon console                                                         |
| `plaid_item_limit_near`         | P3       | `alerts:check-stale` | Linked items are at 80% or more of `PLAID_ITEM_LIMIT`                                                                                | Check your Plaid plan before linking more                                                 |
| `run_summary`                   | P4       | `sync:all`           | After a run that got as far as classifying, if `ALERT_SEND_SUMMARY=true`                                                             | Nothing: counts only                                                                      |

How `sync:all` picks alerts (exit codes are unchanged, see [DATABASE.md](DATABASE.md#10-scheduled-sync)):

- Database unreachable: `database_unreachable`.
- Exit 2 otherwise: `sync_total_failure`, plus `plaid_item_needs_attention` if any item needs attention.
- Investments needing the owner: `plaid_investments_unavailable` (alongside whatever else applies, including `sync_total_failure`), see below.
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

## Offsite copies

`backup:offsite` copies the encrypted backups to remote storage (`docs/OFFSITE.md`). It raises `offsite_upload_failed` when it fails. `alerts:check-stale` raises `offsite_copy_too_old` when the newest confirmed offsite copy of an expected kind is more than 14 days old. **Set `OFFSITE_REMOTE` only after the first successful manual upload**, because it switches that check on and a missing record counts as too old. Nothing is sent when `OFFSITE_REMOTE` is unset, and the job then exits 2 with a line saying it is not set up. Alert fields are a backup kind and an age in days only.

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

## Investments alert

`plaid_investments_unavailable` is raised once per run (counts only: institutions affected and total) when an institution's holdings or trades call fails with one of:

- `ADDITIONAL_CONSENT_REQUIRED`: Plaid needs more consent for investments.
- A persistent item error: `INVALID_ACCESS_TOKEN`, `ITEM_NOT_FOUND`, `ACCESS_NOT_GRANTED`, `NO_ACCOUNTS`, or `USER_PERMISSION_REVOKED`. These are the codes that set an item to `error`.

Both need the owner to act, and they do not clear on their own, so the alert repeats on every run until fixed (like the other P1 and P2 alerts). The alert never carries the code or an institution name. To see the code, run `npm run sync:plaid -- --only investments`, or read the `Investments item N of M: holdings failed (CODE)` line in the sync output.

**These codes do not alert, on purpose:** `PRODUCTS_NOT_SUPPORTED`, `NO_INVESTMENT_ACCOUNTS`, and `PRODUCT_NOT_READY`. They are normal for banks that have no investment accounts, or whose investments are not ready yet, so alerting on them would fire every day for institutions that are working as intended. They are printed (`holdings skipped (CODE)`) and are not failures. The rule is stateless (it does not remember earlier runs), so there is no "skipped for N days" alert; a persistent `PRODUCT_NOT_READY` is visible in the output only. An empty response with no error is also not alerted: it is legitimate for an account with no positions.

### Investments diagnostic

`sync:plaid` and `sync:all` print counts-only lines for every institution (in `sync:all` too, because they name nothing), to tell "Plaid returned nothing" from "the sync dropped it". An institution is identified by its position in the run, and an account by its position in the institution's list plus Plaid's account type and subtype, never by name, last four, id, or institution name:

```text
Investments item 1 of 3: not requested (NOT_IN_PRODUCTS)
Investments item 2 of 3: securities returned 14
Investments item 2 of 3, account 2 of 4 (investment/brokerage): holdings returned 0, mapped 0, dropped 0; securities 0; trades returned 0, mapped 0, dropped 0; replaced 5 stored rows with 0
Investments item 2 of 3, account 3 of 4 (investment/401k): holdings returned 5, mapped 4, dropped 1 (no_quantity 1); securities 5; trades returned 9, mapped 9, dropped 0
Investments item 2 of 3, account 4 of 4 (investment/ira): not in holdings response; trades returned 0, mapped 0, dropped 0
Investments item 3 of 3: holdings failed (ADDITIONAL_CONSENT_REQUIRED)
```

- **Drop reasons** are a closed list: holdings `no_quantity` (Plaid gave no quantity), `account_not_listed` (the holding names an account the response never described), `account_skipped` (the account was described but could not be used); trades `no_amount` and `account_skipped`.
- **`not in holdings response`**: the account is in the institution's account list, but Plaid's holdings response did not list it at all.
- **`replaced N stored rows with 0`**: today's stored rows for the account were replaced by nothing, because Plaid returned no holdings for it in this run. Each run replaces the account's rows for today, so this is how a closed position (or an empty or partial response from Plaid) shows up. The behavior is unchanged; the line only reports it.
- **Error codes** are Plaid's `error_code` (checked to be capital letters and underscores), printed for a failed or skipped call. Messages are never printed.

## Staleness check

`alerts:check-stale` notices jobs that stopped working, which no job can report about itself.

```powershell
npm --prefix be run alerts:check-stale
```

| Check       | Alert                        | Rule                                                                                                                                                                                                                                            |
| ----------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backups     | `backup_stale` (P1)          | The newest database backup, or the newest tokens backup, is **more than 14 days** old (exactly 14 days is fine), or there is none. A missing or unreadable `BACKUP_DIR` counts as no backups                                                    |
| Offsite     | `offsite_copy_too_old` (P1)  | Only when `OFFSITE_REMOTE` is set. The newest offsite copy of an expected kind is **more than 14 days** old, or none is recorded. Read from the database, not the network. A kind whose local backup is already stale is left to `backup_stale` |
| Sync        | `sync_stale` (P2)            | The last successful sync is **more than 36 hours** ago                                                                                                                                                                                          |
| Database    | `database_unreachable` (P1)  | The database cannot be reached. The remaining database checks are skipped                                                                                                                                                                       |
| Storage     | `storage_nearing_limit` (P3) | Mondays only. Database size is at **80% or more** of `STORAGE_LIMIT_MB`. Skipped when the variable is unset                                                                                                                                     |
| Plaid items | `plaid_item_limit_near` (P3) | Mondays only (in `APP_TIMEZONE`). Linked items are at **80% or more** of `PLAID_ITEM_LIMIT`. Skipped when the variable is unset                                                                                                                 |

- **Which backups to expect** is `BACKUP_KINDS_EXPECTED`: `db,tokens` (the default), `db`, or `tokens`. The jobs container has no Plaid token files, so it sets `db`, and then the staleness check does not look at token backups at all (its line reads `tokens not checked`). A kind that is not expected is never stale. Any other value is ignored with `Check: BACKUP_KINDS_EXPECTED ignored (use db, tokens, or db,tokens)` and both kinds are expected, so a typo can only add checks. **Known gap after a jobs cutover:** until then your PC's own check (the default, both kinds) watches the token backup. Once the active runner is `container`, the PC's check is skipped by the guard, so nothing alerts if the PC's `backup:tokens` task simply stops running (a run that fails still raises `backup_tokens_failed`). It is on the roadmap.
- **Backup age** comes only from the UTC timestamp in the backup file names (`db-<UTC timestamp>.dump.enc` and `tokens-<UTC timestamp>.tokens.enc`). File contents are never read and file names are never printed. A name with an impossible date, or any other file, is ignored. A timestamp in the future counts as age 0. The alert says which kind is stale (`database`, `tokens`, or both) and the age in whole days of the older stale one (left out when there is no backup at all).
- **Sync age** comes from the `job_runs` table, where `sync:all` records its last attempt and last success. Only timestamps and the exit code are stored. A run counts as a success at exit 0 or 1 (something synced), so one institution stuck on a login does not make the sync look dead every day; that case is `plaid_item_needs_attention`. Exit 2, a skipped run (another run held the lock), and an unreachable database do not count.
- **If `job_runs` has no row at all, `sync_stale` does nothing.** That is the state before the first `sync:all` run after the migration, so it will not alert on a sync that has simply not run since. The check prints `no sync run recorded yet; sync_stale skipped`.
- **A row that has an attempt but never a success** counts from its first attempt: it is stale once that is more than 36 hours ago.
- **Recording is best effort.** If the `job_runs` table does not exist yet (run `npm --prefix be run db:migrate`), or the write fails, `sync:all` carries on exactly as before and prints one line with a fixed code, for example `Job runs: not recorded (job_runs_missing)`. It never changes the sync or its exit code. The staleness check reports a missing table as `sync status unavailable (table missing: run db:migrate)` and does not alert.
- **The Monday checks** need no stored state: because they only run on Mondays (in `APP_TIMEZONE`), a condition that stays true alerts once a week instead of every day.
- **Limits are yours to set.** Nothing guesses your Neon or Plaid limits. `STORAGE_LIMIT_MB` (the storage limit in megabytes, from the Neon console) and `PLAID_ITEM_LIMIT` (how many institutions your plan allows) go in `be/.env`. Anything that is not a positive whole number is ignored and named once, without its value.

Every line starts with a UTC timestamp, like `2026-12-16T21:31:02.479Z Check: …` (the samples below leave it out). The timestamp is only in what the script prints; the Discord message never has one.

Exit codes: 0 nothing to report, 1 an alert was raised, 2 it could not run fully (invalid configuration, or no `DATABASE_URL` so the database checks were skipped). Each alert id is sent at most once per run. Output is counts and fixed text, for example:

```text
Check: newest backup: database 1 days, tokens 2 days
Check: sync is recent
Check: storage and Plaid item limits are checked on Mondays
```

### Skipped runs and the staleness check

When two places can run the jobs, `alerts:check-stale` is guarded too (see "Active runner" in `docs/DATABASE.md`). A run that is skipped because another runner is active prints one line and raises nothing: no alert and no `job_runs` row. So the container jobs, including this check, must be scheduled before the runner is switched to `container`; otherwise nothing checks for stale backups or syncs.

### Scheduled task (Windows Task Scheduler)

Like the sync and backup tasks, this runs for your user and appends its output to a log in the backup folder. Daily at 7 PM; `-StartWhenAvailable` runs a missed start as soon as the computer is on. Adjust the repo path:

```powershell
$repo = 'C:\path\to\personal-finance-dashboard'
$logDir = "$env:USERPROFILE\finance-backups"
New-Item -ItemType Directory -Force $logDir | Out-Null

$action = New-ScheduledTaskAction -Execute 'cmd.exe' `
  -Argument "/c npm --prefix `"$repo\be`" run alerts:check-stale >> `"$logDir\alerts-check.log`" 2>&1"
$trigger = New-ScheduledTaskTrigger -Daily -At 7pm
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'finance-alerts-check' -Action $action `
  -Trigger $trigger -Settings $settings `
  -Description 'Alert if a sync or backup has gone stale (npm run alerts:check-stale)'
```

```powershell
Start-ScheduledTask -TaskName 'finance-alerts-check'                      # try it now
Get-ScheduledTaskInfo -TaskName 'finance-alerts-check'                    # LastTaskResult is the exit code (0, 1, or 2)
Get-Content "$env:USERPROFILE\finance-backups\alerts-check.log" -Tail 20 # recent output
```

**Limitation: it runs on this PC.** If the computer is off, asleep, or the task is disabled, the check does not run, so it cannot tell you that. With `-StartWhenAvailable` it runs when the computer comes back on, so a long outage is reported late, not while it is happening. It also shares a failure with what it watches: a PC that is off all day stops the sync, the backups, and this check together. Catching that needs something outside this computer, such as a heartbeat service the check pings, which is on the roadmap but not built.
