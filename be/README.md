# be

Backend for the personal finance dashboard: Node + TypeScript (ESM), Express, and Drizzle on Postgres (Neon in development and production, local Docker Postgres for tests).

## Setup

1. `npm install`
2. Copy `.env.example` to `.env` and set `DATABASE_URL`. Never commit `.env`.
3. `npm run dev` (needs `DATABASE_URL`), then check `GET http://127.0.0.1:3000/health`. The read API is under `/api`: see `../docs/API.md`.

## Scripts

Run these from `be/`, or from the repo root with `npm --prefix be run <script>`.

| Script                                 | What it does                                                                                                                                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                          | Start with reload (tsx watch)                                                                                                                                                                                           |
| `npm run build`                        | Compile `src/` and `scripts/` to `dist/`                                                                                                                                                                                |
| `npm run start`                        | Run the compiled server                                                                                                                                                                                                 |
| `npm run test`                         | Run tests once with Vitest                                                                                                                                                                                              |
| `npm run lint`                         | Lint with ESLint                                                                                                                                                                                                        |
| `npm run typecheck`                    | Run TypeScript without emitting                                                                                                                                                                                         |
| `npm run format`                       | Format with Prettier                                                                                                                                                                                                    |
| `npm run db:generate`                  | Generate SQL migrations from `src/db/schema.ts` into `migrations/`                                                                                                                                                      |
| `npm run db:migrate`                   | Apply migrations to the database in `DATABASE_URL`                                                                                                                                                                      |
| `npm run import:plaid-tokens`          | Load Plaid token files into `plaid_items`, encrypted (owner only; add `-- --dry-run` to check first)                                                                                                                    |
| `npm run account:due-day`              | Set or clear a credit card's payment due day: `-- <account-uuid> <1-31\|clear>` (owner only; prints one fixed line)                                                                                                     |
| `npm run import:csv`                   | Backfill one credit card account from a bank CSV: `-- <file> <account-uuid> [--apply] [--cutoff YYYY-MM-DD]` (owner only; a dry run unless `--apply`; prints counts only; see `docs/IMPORT.md`)                         |
| `npm run classify:run`                 | Classify transactions: transfer pairs, flow types, Plaid categories, and category rules (owner only; add `-- --dry-run` to see the counts without writing)                                                              |
| `npm run sync:plaid`                   | Sync Plaid accounts, balances, transactions, and investments (owner only; `-- --item "<institution name>"` for one institution, `-- --only transactions` or `-- --only investments` for one product)                    |
| `npm run sync:all`                     | Unattended refresh: Plaid sync, then classification, under a lock, with retries and optional Discord alerts by severity (owner only; exit 0 success, 1 partial failure, 2 hard failure)                                 |
| `npm run alerts:check-stale`           | Alert if a sync or backup went stale (backup over 14 days, no sync success in 36 hours) and, on Mondays, if storage or the Plaid item limit is near; exit 0 nothing, 1 alert raised, 2 could not run fully (owner only) |
| `npm run jobs:runner -- --show`        | Show or set (`--set local` or `container`) which place runs the scheduled jobs (owner only)                                                                                                                             |
| `npm run alerts:test -- --severity P2` | Build one alert and print it; sends nothing unless `--send` is given (owner only)                                                                                                                                       |
| `npm run backup:db`                    | Encrypted `pg_dump` of `DATABASE_URL` into `BACKUP_DIR`, run in Docker (owner only; `-- --keep N` keeps the newest N, default 14)                                                                                       |
| `npm run backup:tokens`                | Encrypted backup of the Plaid token files into `BACKUP_DIR` (owner only; prints the file count only)                                                                                                                    |
| `npm run backup:offsite`               | Copies new encrypted backups to remote storage with rclone, add-only (owner only; see `docs/OFFSITE.md`)                                                                                                                |
| `npm run restore:check`                | Decrypt a backup and prove it restores: a db backup goes into a temporary database in the local `test-db` container, then is dropped; a tokens backup is validated (owner only)                                         |
| `npm run restore:tokens`               | Write the token files from a tokens backup into `-- --to <folder>` (owner only; refuses the repo and existing files)                                                                                                    |

drizzle-kit reads `DATABASE_URL` from the environment, so export it in your shell (or load `.env`) before running the `db:*` scripts. `import:plaid-tokens` loads `be/.env` itself (Node's `--env-file`) and reads `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY`, and optionally `PLAID_TOKENS_DIR` from it. `be/.env` must exist, and variables already set in your shell take precedence over the file.

`classify:run` loads `be/.env` itself and needs only `DATABASE_URL`. It prints counts only, and running it twice changes nothing the second time. See the Classification section of `docs/ARCHITECTURE.md`.

`sync:plaid` also loads `be/.env` itself. It prints counts-only `Investments item N of M` diagnostic lines per institution and account (positions and Plaid types, never names), which `sync:all` shows too; see `docs/ALERTS.md`. It needs `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY`, `PLAID_CLIENT_ID`, `PLAID_SECRET`, and `PLAID_ENV` (`sandbox` or `production`); the Plaid variables are optional for the server and CI. Accounts and balances always sync; `--only` limits the rest to transactions or to investments (holdings and trades), and combines with `--item`. A product that Plaid reports as not ready or not supported for an institution is skipped and named in the output. It prints only institution names, counts, and Plaid error codes, and exits 1 if any institution failed. If an investments response lists an account `/accounts/get` didn't return, it is created under the institution (or skipped if it can't be used); the output counts these and names only the Plaid type and subtype. Holdings keep one set of rows per day; trades are backfilled for 365 days the first time and re-fetched for 30 days after that. It syncs items with status `active` only; an item that needs a new login is marked `login_required` and skipped until it is re-linked and set back to `active`.

The server needs `DATABASE_URL` and listens on `HOST` (default `127.0.0.1`) and `PORT`. It serves `/health` and the read-only API under `/api` (accounts, net worth and its history, monthly summary, spending by category, transactions, holdings). If `API_TOKEN` is set, `/api` requires `Authorization: Bearer <token>`; with `NODE_ENV=production` the token is required and the server won't start without it. `APP_TIMEZONE` (default `America/New_York`) decides what "today" and "this month" mean; the database stays UTC. See `docs/API.md` for every endpoint and example responses (fake data). `src/db/seed/fakeData.ts` holds the fake data for tests and demo mode; it refuses databases whose name doesn't contain `test`.

The scheduled jobs `sync:all`, `alerts:check-stale`, and `backup:db` first check the active-runner setting and skip, with one fixed line and exit 0, when another runner is active. `JOBS_RUNNER_ID` (`local` by default, or `container`) is this run's identity, and `--force` bypasses the check. `backup:tokens` is not guarded (the token files live on the PC). See "Active runner" in `docs/DATABASE.md`.

`sync:all` loads `be/.env` itself and needs the same variables as `sync:plaid`; the Discord alert settings are optional (see `docs/ALERTS.md`). It runs `syncPlaid` (`src/plaid/sync.ts`) and `runClassification` (`src/jobs/classify.ts`) from `src/jobs/syncAll.ts`, with a Postgres advisory lock so only one run works at a time (a second exits 0). Transient Plaid errors (network, 429, 5xx) are retried up to 2 times per institution (`src/plaid/retry.ts`). It prints one counts-only line per step and never names institutions; it raises catalog alerts by severity (`src/alerts/`, see `docs/ALERTS.md`) and records its last attempt and success in `job_runs` (best effort, never failing the sync). See "Scheduled sync" in `docs/DATABASE.md` for exit codes and a daily Task Scheduler example.

The backup scripts load `be/.env` themselves and need `BACKUP_ENCRYPTION_KEY` (base64, 32 bytes, different from `TOKEN_ENCRYPTION_KEY`). `BACKUP_DIR` defaults to `%USERPROFILE%\finance-backups` and must be outside the repo; `PG_DOCKER_IMAGE` defaults to `postgres:18`. `backup:db` also needs `DATABASE_URL` and Docker (or `PG_DUMP_MODE=local` with `pg_dump` on `PATH`); `restore:check` needs Docker and `docker compose up -d test-db`, and never reads `DATABASE_URL`. Files are named `db-<UTC timestamp>.dump.enc` and `tokens-<UTC timestamp>.tokens.enc`; `restore:check` and `restore:tokens` use the newest one when no file is given. Encryption is in `src/security/fileCrypto.ts`; the rest is in `scripts/backup/`. See "Encrypted backups" in `docs/DATABASE.md` for every command and a weekly Task Scheduler example.

## API errors

Every error response is `{ "error": { "status", "code", "reason"?, "message", "ref", "fields"? } }` with fixed text. Send the `ref` (also the `X-Request-Id` header) to find the matching log line, which has the SQLSTATE and source location for a 5xx. Full runbook and log format: `docs/API.md`.

| Status | `code`                | `reason`               | `message`                               | When                                                                                 |
| ------ | --------------------- | ---------------------- | --------------------------------------- | ------------------------------------------------------------------------------------ |
| 400    | `invalid_request`     |                        | The request is not valid.               | Bad, missing, unknown, or repeated parameter (`fields` names them)                   |
| 401    | `unauthorized`        |                        | Authentication is required.             | No valid bearer token (log: `token_missing` or `token_mismatch`)                     |
| 404    | `not_found`           |                        | Not found.                              | Unknown path or a method other than GET (log: `unknown_route` or `record_not_found`) |
| 500    | `internal_error`      |                        | Something went wrong.                   | A bug or an unrecognized failure                                                     |
| 503    | `service_unavailable` | `schema_out_of_date`   | The service is temporarily unavailable. | Database is behind this build: run `npm run db:migrate`                              |
| 503    | `service_unavailable` | `database_unavailable` | The service is temporarily unavailable. | Database unreachable or connection dropped                                           |
| 503    | `service_unavailable` | `query_timeout`        | The service is temporarily unavailable. | A query ran too long                                                                 |

## Docker

The image is built from `be/` only and runs as the non-root `node` user:

```sh
docker build -t pfd-be .
docker run --rm -p 3000:3000 -e DATABASE_URL=... pfd-be
```

See `../docs/ARCHITECTURE.md` for the folder layout and design decisions.
