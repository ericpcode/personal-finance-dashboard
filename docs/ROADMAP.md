# Roadmap

What is done and what is left. For how the database layer was built, see [DATABASE.md](DATABASE.md). For design decisions, see [ARCHITECTURE.md](ARCHITECTURE.md). Work is done one pull request at a time.

## Done

- [x] `fe/` and `be/` scaffolded as separate npm projects, with lint, typecheck, tests, Docker, and CI
- [x] Postgres schema, migrations (Drizzle), and database tests against a local Docker Postgres
- [x] Plaid token encryption and a local loader for existing tokens
- [x] Plaid sync: accounts, balances, transactions, holdings, and trades
- [x] Classification: transfer matching, categories from Plaid, and category rules
- [x] Encrypted database and token backups, with a restore check and a weekly schedule
- [x] Daily scheduled sync and classify, with generic Discord alerts on failure
- [x] Read API additions for filters: `GET /api/categories` and `uncategorized=true` on `/api/transactions`
- [x] Dashboard shell: Tailwind and shadcn/ui, routing, token unlock screen, demo mode, and the net worth card
- [x] Overview page: net worth allocation donut (the net worth history chart is parked, not on the page), this month vs last month, income vs spending, and top spending categories

## Next

### Product features

- [x] **Read API**: typed query functions and GET endpoints for net worth (and its history), monthly summary, spending by category, transactions, accounts, and holdings, behind an optional bearer token. See [API.md](API.md). The AI chat will reuse the query functions.
- [x] **Cash tab**: cash accounts with the Overview's cash total, monthly money in and out for 12 months, and credit card balances owed in due-date order against cash on hand, with cash after paying all card balances (`GET /api/cash`, which must be deployed with the web build). No statement amounts, rent, or forecasting.
- [ ] **Accounts page**: a page for accounts. The shell, the overview, the filterable transactions table, the spending page, and the holdings page are done.
- [x] **Holdings page**: positions grouped by account (collapsible), with the account balance beside the holdings value, and a bar chart of the 10 largest positions. See the frontend README.
- [ ] **Trades history page** (needs a `/api/trades` endpoint).
- [x] **Spending page**: spending by category for any of the last 24 months or a whole year, ranked bars with subcategory drill-down, and links into the matching transactions.
- [x] **Transactions page**: a filterable table (dates, account, category tree plus Uncategorized, type) with filters in the URL and "Load more" cursor paging.
- [x] **Net worth history chart** (parked: kept and tested, but not shown on the overview now). It showed a "history builds daily" note until there are two days of snapshots.
- [ ] **Editing in the UI**: change a transaction's category (recorded as manual), and manage categories and rules without SQL.
- [ ] **AI chat tab**: tool definitions over the read API's query functions, Claude API with prepaid credits (start with the smaller model), capped results, and no account numbers or tokens ever sent to the model. See the chat model decision in ARCHITECTURE.md.
- [ ] Optional later: budgets, recurring and subscription detection, investment allocation and performance views.

### Data completeness

- [ ] **CSV import with dedupe**: for institutions that cap Plaid history, accounts Plaid cannot read fully, and manual statements. Match on Plaid transaction id first, then date, amount, and normalized description. Uses `import_batches` so a bad import can be rolled back. Re-run classification afterward so transfers whose other leg was missing get paired.
- [ ] **Small cleanup**: rules for one-sided transfers to accounts whose activity is not synced, review unpaired card payments, and a monthly-totals sanity check.
- [ ] **Plaid Link flow in the app**: needed to re-link an institution that requires a new login, or to add one. Plaid Trial plans limit the number of Items, so avoid re-linking casually.

### Hosting and access

- [x] **Docker Compose deployment behind Tailscale**: `deploy/` (tailscale sidecar, nginx web, api, on-demand jobs), run first on the Windows PC with the jobs still native (Stage 1). Procedure and the list of what could not be tested are in `docs/DEPLOYMENT.md`.
- [ ] **Choose a cloud host**: any machine with Docker works. Building the web image on a 1 GB host may run out of memory, so pair this with CI image publishing.
- [ ] **Publish images from CI**: build and push `api`, `jobs`, and `web` images to a registry, so a host pulls instead of building.
- [x] **Offsite backups**: `backup:offsite` copies the encrypted backup files to storage outside the machine with rclone (`docs/OFFSITE.md`), with alerts for a failed upload and for copies gone stale. **The jobs cutover to a server waits for the first upload and a `restore:check -- --offsite` to succeed.**
- [ ] Offsite follow-up: after the jobs cutover the container's checks expect `db` only, so nothing alerts if the PC's token offsite uploads simply stop running (a failed run still alerts).
- [ ] **Private access**: Tailscale-only is done in the stack. Decide whether the UI also needs its own login.
- [x] **Demo mode (frontend)**: `VITE_DEMO=true` or the unlock screen's "Try demo data" serves fake data with no network calls.
- [ ] **Demo mode (backend)**: a separate database seeded with fake data (`seedFakeData`), so a hosted copy can be shown without real data.
- [x] **Active runner guard**: a `jobs_active_runner` setting (`local` or `container`) and a per-run identity (`JOBS_RUNNER_ID`) so the scheduled jobs never run twice; `jobs:runner` shows or changes it, and `--force` bypasses it. See `docs/DATABASE.md`.
- [ ] **Watch the token backup after the jobs cutover**: the PC's `backup:tokens` is not guarded, but its staleness is only checked by `alerts:check-stale`, which the PC skips once the active runner is `container`. Add a PC-side check for token backups (or a heartbeat), so a PC task that stops running is noticed.
- [x] **Containerized `jobs` service (built)**: the image, entrypoint, compose service, Windows wrapper, and Linux timers exist (`docs/DEPLOYMENT.md`).
- [ ] **Jobs cutover (Stage 2)**: schedule the container jobs, prove them with `--force`, then `jobs:runner -- --set container` (rollback: `--set local`); `backup:tokens` stays on the PC. **Wait for offsite backups first.**

### Operations and security

- [ ] Keep both encryption keys in a password manager, and run a restore drill periodically.
- [x] Add alerts for backup failures, with severity levels (P1 to P4) and a closed alert catalog. See `docs/ALERTS.md`.
- [x] Staleness check (`alerts:check-stale`): `backup_stale`, `sync_stale`, `database_unreachable`, and the weekly storage and Plaid item limit checks, with a scheduled task. See `docs/ALERTS.md`.
- [ ] A heartbeat outside this PC (for example a ping the staleness check sends to an external service), so a PC that is off all day is noticed.
- [ ] Use `sslmode=verify-full` for database connections.
- [ ] Turn on GitHub secret scanning and push protection for this public repo, and keep dependencies updated.
- [ ] Restrict database network access if the plan allows it.
- [ ] Key rotation for the token and backup keys (not implemented).
- [ ] **Login** (password or passkey with a session cookie) to replace the pasted bearer token, which is stored in the browser.
- [ ] Send the frontend security headers from the host (`frame-ancestors`, `nosniff`, `Referrer-Policy`, CSP) and add CORS only if the API ends up on a separate origin. See ARCHITECTURE.md.
- [ ] Keep docs current, add frontend tests, and polish the README.

## Known technical debt

- Transfers are not matched between transactions and trades, so money sent to accounts whose activity is not synced as transactions needs a rule to avoid counting as an expense.
- The rule "`plaid_account_id` only on Plaid institutions" is enforced in application code, not by a database constraint.
- Removed or amended investment trades cannot be detected with the endpoint used.

## Open decisions

- Hosting target for the backend
- Whether the UI needs a login on top of Tailscale
- Backend demo mode design (separate seeded database vs. a flag)

## Suggested order

1. Read API
2. Dashboard shell and overview, then the remaining pages
3. CSV import and data cleanup
4. Hosting, Tailscale, and demo mode
5. AI chat
6. Hardening and docs, alongside the above
