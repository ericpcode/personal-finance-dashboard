# be

Backend for the personal finance dashboard: Node + TypeScript (ESM), Express, and Drizzle on Postgres (Neon in development and production, local Docker Postgres for tests).

## Setup

1. `npm install`
2. Copy `.env.example` to `.env` and set `DATABASE_URL`. Never commit `.env`.
3. `npm run dev`, then check `GET http://localhost:3000/health`.

## Scripts

Run these from `be/`, or from the repo root with `npm --prefix be run <script>`.

| Script                        | What it does                                                                                                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                 | Start with reload (tsx watch)                                                                                                                                                                        |
| `npm run build`               | Compile to `dist/`                                                                                                                                                                                   |
| `npm run start`               | Run the compiled server                                                                                                                                                                              |
| `npm run test`                | Run tests once with Vitest                                                                                                                                                                           |
| `npm run lint`                | Lint with ESLint                                                                                                                                                                                     |
| `npm run typecheck`           | Run TypeScript without emitting                                                                                                                                                                      |
| `npm run format`              | Format with Prettier                                                                                                                                                                                 |
| `npm run db:generate`         | Generate SQL migrations from `src/db/schema.ts` into `migrations/`                                                                                                                                   |
| `npm run db:migrate`          | Apply migrations to the database in `DATABASE_URL`                                                                                                                                                   |
| `npm run import:plaid-tokens` | Load Plaid token files into `plaid_items`, encrypted (owner only; add `-- --dry-run` to check first)                                                                                                 |
| `npm run classify:run`        | Classify transactions: transfer pairs, flow types, Plaid categories, and category rules (owner only; add `-- --dry-run` to see the counts without writing)                                           |
| `npm run sync:plaid`          | Sync Plaid accounts, balances, transactions, and investments (owner only; `-- --item "<institution name>"` for one institution, `-- --only transactions` or `-- --only investments` for one product) |

drizzle-kit reads `DATABASE_URL` from the environment, so export it in your shell (or load `.env`) before running the `db:*` scripts. `import:plaid-tokens` loads `be/.env` itself (Node's `--env-file`) and reads `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY`, and optionally `PLAID_TOKENS_DIR` from it. `be/.env` must exist, and variables already set in your shell take precedence over the file.

`classify:run` loads `be/.env` itself and needs only `DATABASE_URL`. It prints counts only, and running it twice changes nothing the second time. See the Classification section of `docs/ARCHITECTURE.md`.

`sync:plaid` also loads `be/.env` itself. It needs `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY`, `PLAID_CLIENT_ID`, `PLAID_SECRET`, and `PLAID_ENV` (`sandbox` or `production`); the Plaid variables are optional for the server and CI. Accounts and balances always sync; `--only` limits the rest to transactions or to investments (holdings and trades), and combines with `--item`. A product that Plaid reports as not ready or not supported for an institution is skipped and named in the output. It prints only institution names, counts, and Plaid error codes, and exits 1 if any institution failed. If an investments response lists an account `/accounts/get` didn't return, it is created under the institution (or skipped if it can't be used); the output counts these and names only the Plaid type and subtype. Holdings keep one set of rows per day; trades are backfilled for 365 days the first time and re-fetched for 30 days after that. It syncs items with status `active` only; an item that needs a new login is marked `login_required` and skipped until it is re-linked and set back to `active`.

## Docker

The image is built from `be/` only and runs as the non-root `node` user:

```sh
docker build -t pfd-be .
docker run --rm -p 3000:3000 -e DATABASE_URL=... pfd-be
```

See `../docs/ARCHITECTURE.md` for the folder layout and design decisions.
