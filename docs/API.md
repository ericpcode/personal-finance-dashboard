# Read API

Read-only HTTP API the dashboard uses (and the AI chat will reuse through the same query functions). GET only: nothing here writes data or moves money. Code: routes in `be/src/routes/`, query functions in `be/src/db/queries/`, pure net worth logic in `be/src/finance/netWorth.ts`.

All examples use the fake seed data (`be/src/db/seed/fakeData.ts`): no real names, ids, or amounts.

## Conventions

- **Base path** `/api`. `/health` (no `/api`, no auth) returns `{"status":"ok"}` only.
- **Money is a string** with two decimals, exactly as stored (`"-1612.90"`). Never a JSON number. Positive = money in, negative = money out. Debt (credit cards, loans) is negative. Quantities and prices are strings too.
- **Dates** are `YYYY-MM-DD`, months are `YYYY-MM`. Plain dates are used as stored and never shifted by a time zone.
- **Time zone:** the database is UTC. `APP_TIMEZONE` (default `America/New_York`) is used only to decide what "today" and "this month" mean when a request leaves them out, and which day a balance snapshot belongs to.
- **Names** are snake_case.
- **Responses are never cached** (`Cache-Control: no-store`).
- **Unknown query parameters are rejected**, and so is a repeated one.

## Access

- The server listens on `HOST` (default `127.0.0.1`; the Docker image sets `0.0.0.0`).
- If `API_TOKEN` is set, every `/api` request needs `Authorization: Bearer <token>` (compared in constant time). In production (`NODE_ENV=production`) the token is required, and the server refuses to start without one. The token must be at least 32 characters. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
- The token is never logged, and request bodies are not read.
- Authentication runs before routing, so an unauthenticated caller gets `401` for every path, existing or not.

### Development only: an empty token

For local development, `DEV_ALLOW_EMPTY_TOKEN=true` (in `be/.env`; see `be/.env.example`) lets the unlock screen and API calls work **with no token at all**, so you do not have to type it. The unlock screen and a direct API call use the same check (there is one credential, `API_TOKEN`), so this covers both. It is **off by default** and applies only when **all** of these hold:

- `DEV_ALLOW_EMPTY_TOKEN` is exactly `true`,
- `NODE_ENV` is `development`,
- `HOST` is a loopback address (`127.x.x.x`, `::1`, or `localhost`), and
- the request itself passes the checks below.

Per request, a request with no token (no `Authorization` header, an empty one, or `Bearer` with nothing after it) is accepted only if **all** of these hold. This closes DNS rebinding, where a web page makes the browser send requests to your local server under the attacker's own host name:

- the connection comes from loopback (`127.x.x.x`, `::1`, or IPv4-mapped `::ffff:127.x.x.x`),
- the `Host` header is `localhost`, `127.0.0.1`, or `[::1]` (any port), and
- an `Origin` header, if present, is an `http` or `https` origin on `localhost`, `127.0.0.1`, or `[::1]` (any port, so the Vite dev server works).

Anything else is refused with the usual `401`, and the log line says `dev_bypass_refused`. A token that is present but wrong is **always** rejected, and the right token always works. Every time the bypass is on, the server logs a warning at startup that says the API is open on loopback (no values in it).

**Production is unchanged.** `production` and `test` can never turn the bypass on, even if the variable is set, and neither can a server that listens beyond loopback (the Docker image and `deploy/docker-compose.yml` set `NODE_ENV=production` and `HOST=0.0.0.0`). The deployment files never contain the variable (the compose check fails if one does). In production a token is still required to start, and requests still need it.

## Errors

Every error response has the same shape, built from a closed catalog in `be/src/http/errorCatalog.ts`:

```json
{
  "error": {
    "status": 503,
    "code": "service_unavailable",
    "reason": "schema_out_of_date",
    "message": "The service is temporarily unavailable.",
    "ref": "9f3c01ab"
  }
}
```

| Field     | Always?  | Meaning                                                                                                                                     |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`  | yes      | The HTTP status, repeated in the body.                                                                                                      |
| `code`    | yes      | Stable, from the catalog below. Branch on this, never on `message`.                                                                         |
| `reason`  | 503 only | Why the service is unavailable. A closed set, chosen by the server's classifier, never taken from an error.                                 |
| `message` | yes      | Fixed text per `code`. It never contains anything from the failure itself.                                                                  |
| `ref`     | yes      | A random 8-character id the server generates for each request. The same value is in the `X-Request-Id` response header and in the log line. |
| `fields`  | 400 only | Names of the bad query parameters, never their values.                                                                                      |

`ref` is always generated by the server. A caller-supplied `X-Request-Id` is ignored, so nothing the caller sends can end up in the logs.

### Catalog and runbook

Find the line with the same `ref` in the backend log, then use this table.

| Status | Code                  | Reason                 | Meaning                                                                  | What to check                                                                                                                                                                                                                                                               |
| ------ | --------------------- | ---------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `invalid_request`     |                        | A parameter is missing, malformed, out of range, unknown, or repeated.   | `fields` lists which. Fix the request. (Also used when the web framework rejects a request, for example a malformed URL.)                                                                                                                                                   |
| 401    | `unauthorized`        |                        | No valid bearer token. Sends `WWW-Authenticate: Bearer`.                 | The log line has `detail=token_missing` (no `Bearer` header) or `detail=token_mismatch` (a token was sent but is wrong), or `detail=dev_bypass_refused` (no token, and the development empty-token setting refused the request's peer, Host, or Origin). Check `API_TOKEN`. |
| 404    | `not_found`           |                        | No such path, or a method other than GET.                                | The log line has `detail=unknown_route` (no such route) or `detail=record_not_found` (the route exists, the record does not).                                                                                                                                               |
| 500    | `internal_error`      |                        | A bug or an unexpected failure.                                          | The log line has `sqlstate` (if the database raised it), `error` (the class name), and `at` (the first source location in this project).                                                                                                                                    |
| 503    | `service_unavailable` | `schema_out_of_date`   | The database is missing a table, column, or function this build expects. | Run `npm --prefix be run db:migrate`. The startup log also says how many migrations are pending. SQLSTATE `42703`, `42P01`, `42883`, `42704`, `3F000`.                                                                                                                      |
| 503    | `service_unavailable` | `database_unavailable` | The database cannot be reached, or closed the connection.                | Is the database up? Is `DATABASE_URL` right? SQLSTATE class `08`, `28`, `57P01`–`57P03`, `53300`, `3D000`, or a refused/reset/timed-out connection.                                                                                                                         |
| 503    | `service_unavailable` | `query_timeout`        | A query was cancelled for taking too long.                               | Check database load and slow queries. SQLSTATE `57014`.                                                                                                                                                                                                                     |

A `500` never has a `reason`. A SQLSTATE the table does not list (for example `23505`, a constraint violation) is a `500`, and the code is in the log line.

### The log line

The backend writes one line per request (not `/health`), when the response finishes:

```
level=warn time=2026-06-15T16:00:00.123Z method=GET route=/api/transactions status=400 code=invalid_request ref=9f3c01ab ms=3
level=error time=2026-06-15T16:00:07.250Z method=GET route=/api/accounts status=503 code=service_unavailable reason=schema_out_of_date ref=9f3c01ab ms=12 sqlstate=42703 error=Error at=src/db/queries/run.ts:16 hint="run npm run db:migrate"
```

- `time` is when the response finished, in UTC: ISO 8601 with milliseconds and a trailing `Z`. It is the server's clock and nothing else, and it comes right after `level`, so a line still starts with `level=`.
- `level` is `info` for 2xx and 3xx, `warn` for 4xx, `error` for 5xx. `route` is the route pattern, never the query string or any value from the URL; a path no route matched is `-`. `method` is one of the standard methods, else `OTHER`. `ms` is the duration. `aborted=yes` means the client left before the response finished.
- `code`, `reason`, `ref`, and `detail` come from the catalog and are not taken from an error. `detail` (401 and 404 only) is never in the response.
- 5xx lines add `sqlstate` (a 5-character Postgres code, if there was one), `error` (the class name, checked against a strict pattern), and `at` (the first stack frame inside this project, as a repo-relative `path:line`; frames in `node_modules`, Node, or outside the project are skipped). A line with a `reason` also has a fixed `hint`.
- **Never logged or returned:** error messages, SQL, parameters, row data, headers, request bodies, tokens, query strings, or absolute paths. Tests (`be/src/http/leak.test.ts`) put fake secrets in all of those and check none reach a response, a header, or the console, and that every line matches one strict format.

At startup the server also checks, once, whether the database has every migration this build ships (`event=startup_schema`, logged at `error` level with `pending=N` and the `db:migrate` hint when behind). It only reads: it never migrates, and a failed check never stops the server.

### For the frontend

Mirror this contract rather than parsing messages. Show the fixed message and the `ref` (so a screenshot or a copied line can be matched to the log); a `503` with `reason` may get its own hint, but unknown values of `reason` or `code` must fall back to the generic text. Never show or log anything but these fields. The frontend does this: see "Errors and diagnostics" in `fe/README.md`.

## Net worth mapping

| Bucket        | Account types                                           | Notes                                           |
| ------------- | ------------------------------------------------------- | ----------------------------------------------- |
| `cash`        | `checking`, `savings`                                   | Savings includes money market, CD, and HSA      |
| `investments` | `brokerage`, `crypto`, `retirement`, `investment_other` | Latest balance snapshot; split three ways below |
| `credit_debt` | `credit`, `loan`                                        | Negative                                        |
| `excluded`    | `other`                                                 | Listed in the breakdown, never counted          |

- `total_assets = cash + investments`
- `net_worth = total_assets + credit_debt`
- `liquid = cash + credit_debt` (**cash after debt**; unchanged, and not the same as `liquid_assets`)

Investments are split into three parts, and the parts always add up to `investments`, to the cent:

| Field                    | Account types         | What it holds                                               |
| ------------------------ | --------------------- | ----------------------------------------------------------- |
| `investments_liquid`     | `brokerage`, `crypto` | Brokerage, crypto, mutual funds: can be sold, not cash      |
| `investments_retirement` | `retirement`          | 401(k), IRA, Roth, pension and similar                      |
| `investments_other`      | `investment_other`    | HSA, 529, annuities, and any subtype that is not recognised |

- `investments = investments_liquid + investments_retirement + investments_other`
- `liquid_assets = cash + investments_liquid` (no debt taken off)

Plaid's subtype decides the account type at import (`be/src/plaid/mapping.ts`, a closed list; only the resulting type is stored). A missing or unrecognised investment subtype becomes `investment_other`, so nothing unknown is counted as liquid or retirement. An HSA at a bank (a depository account) is still `savings`. After this mapping changed, existing accounts take their new type on the next `sync:plaid`.

Each account's balance is its **latest balance snapshot** on or before the date. **Investment accounts use the snapshot, not holdings:** Plaid's balance for an investment account already includes its cash, and Plaid also lists that cash as a holding, so adding holdings value would count it twice. `holdings_value` is shown beside the balance for comparison and is never added.

An account counts if it has a snapshot on or before the date and is either active or was still reporting on that date. An older balance than the newest one counted is marked `stale: true` (for example, an institution that failed to sync).

## Totals rules

- **Income and expenses** count only `flow_type` `income` and `expense`. **Transfers are excluded.** Refunds are positive expenses, so they net against spending.
- **Pending transactions are excluded from every total** (monthly summary, spending by category). They appear in `/api/transactions` with `pending: true`.
- `expenses` are returned **signed** (negative), so `net = income + expenses`.

## Endpoints

### `GET /api/accounts`

| Parameter          | Description                         |
| ------------------ | ----------------------------------- |
| `include_inactive` | `true` or `false` (default `false`) |

```json
{
  "accounts": [
    {
      "id": "00000000-0000-4000-8000-200000000001",
      "name": "Acme Checking",
      "bank_name": "Acme Checking",
      "type": "checking",
      "institution": "Acme Fake Bank",
      "last4": "0001",
      "is_active": true,
      "balance": "5600.00",
      "balance_as_of": "2026-06-15",
      "bucket": "cash"
    }
  ]
}
```

`balance` and `balance_as_of` are the latest snapshot, or `null` if the account has none yet. Only the last four digits are ever returned.

**Account names.** `name` is the **display name**: the owner's nickname if one is set, otherwise the bank's name. `bank_name` is always the bank-provided name. `institution` is the institution's name only (no ids). The nickname itself is never returned as a separate field, and every endpoint that returns an account name (`/api/accounts`, `/api/net-worth`, `/api/holdings`, and `/api/transactions`) uses the display name, so a client never has to choose. Accounts are sorted by institution, then display name. Nicknames are set in the database, not through the API (see DATABASE.md).

### `GET /api/categories`

No parameters. Every category, as a flattened tree: each top-level category (by name, ignoring case) followed by its children, so a parent always comes before its children. Meant for building a category filter list for `/api/transactions`.

```json
{
  "categories": [
    {
      "id": "00000000-0000-4000-8000-300000000001",
      "name": "Food and Drink",
      "parent_id": null
    },
    {
      "id": "00000000-0000-4000-8000-300000000002",
      "name": "Groceries",
      "parent_id": "00000000-0000-4000-8000-300000000001"
    },
    {
      "id": "00000000-0000-4000-8000-300000000004",
      "name": "Housing",
      "parent_id": null
    }
  ]
}
```

Names and ids only: no counts, amounts, or rule patterns. `parent_id` is `null` for a top-level category. Categories nobody has used yet are included.

### `GET /api/net-worth`

| Parameter | Description                                   |
| --------- | --------------------------------------------- |
| `date`    | `YYYY-MM-DD`; default today in `APP_TIMEZONE` |

```json
{
  "cash": "15600.00",
  "investments": "21610.00",
  "investments_liquid": "1610.00",
  "investments_retirement": "20000.00",
  "investments_other": "0.00",
  "liquid_assets": "17210.00",
  "total_assets": "37210.00",
  "credit_debt": "-12360.00",
  "credit_card_owed": "360.00",
  "loan_owed": "12000.00",
  "net_worth": "24850.00",
  "liquid": "3240.00",
  "as_of": "2026-06-15",
  "credit_card_as_of": "2026-06-15",
  "accounts": [
    {
      "id": "00000000-0000-4000-8000-200000000004",
      "name": "Globex Brokerage",
      "institution": "Globex Fake Brokerage",
      "type": "brokerage",
      "last4": "0004",
      "balance": "1610.00",
      "as_of": "2026-06-15",
      "holdings_value": "1610.00",
      "bucket": "investments",
      "stale": false,
      "owed": null,
      "next_due_date": null,
      "days_until_due": null
    }
  ]
}
```

`as_of` is the newest snapshot date counted (`null` with all-zero totals if there are no snapshots yet).

**Credit cards and loans.** `credit_debt` is still cards plus loans, as stored (negative when owed). Beside it, two fields show the same debt as **positive amounts owed**, from each account's latest current balance (the balance Plaid reported at the last sync that updated it, nothing else):

- `credit_card_owed`: what is owed on `credit` accounts, that is, minus the sum of their balances. It is **negative when the cards are overpaid in total**: it is not clamped, so it always agrees with net worth. A zero-balance card adds 0.00, and a closed (inactive) card is left out once its last snapshot date has passed, as for every account.
- `loan_owed`: the same for `loan` accounts.
- `credit_card_owed + loan_owed = -credit_debt`, and `net_worth = total_assets + credit_debt`, to the cent, for the totals and for every history point.
- `credit_card_as_of`: the newest snapshot **date** among the counted credit cards (snapshots keep no time of day), or `null` if there are none. If one card was last updated earlier, it is marked `stale` in `accounts`.
- `liquid` is **unchanged**: `cash + credit_debt`, cash after all debt, loans included.

**Per-account debt and due fields.** Each row in `accounts` also has:

- `owed`: on `credit` and `loan` rows, minus the balance as an exact-cents string. **Negative for an overpaid card (not clamped)**; the web app labels it a credit. `null` for every other type.
- `next_due_date` (`YYYY-MM-DD`) and `days_until_due` (whole days, `0` = due today): the next payment due date, from the owner-entered due day of the month, worked out in `APP_TIMEZONE`. A day past the end of a month is moved to its last day. Both are `null` unless **all** of these hold: the account is an open (active) credit card, it owes a balance (`owed` above zero), a due day is set, and the request is for today (no `date`, or `date` equal to today). A past `?date=` always gives `null`, because a due day is a current setting, not history. The due day itself is never returned.
- All three are required in the response and in the web app's schema (`null` is allowed, missing is not), so the api and web must be deployed together.

The database needs the `payment_due_day` column before this api runs: apply the migration first (see `docs/DATABASE.md`).

`credit_card_owed` and `loan_owed` are also on every `/api/net-worth/history` point. **These fields are required in the response and in the web app's schema, so the api and web must be deployed together** (an older web build rejects nothing it already knows, but a newer web build rejects an older api that lacks them).

### `GET /api/net-worth/history`

| Parameter    | Description                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| `from`, `to` | `YYYY-MM-DD`, inclusive. Default: the last 365 days ending today (or ending at `to`). At most 731 days apart |

One point per day, split like `/api/net-worth`. A day with no snapshot for an account uses that account's last known balance. An account starts at its first snapshot, and an inactive one stops after its last. Days before any counted account has a balance are left out.

```json
{
  "from": "2026-06-14",
  "to": "2026-06-15",
  "points": [
    {
      "date": "2026-06-14",
      "cash": "15590.00",
      "investments": "21610.00",
      "total_assets": "37200.00",
      "credit_debt": "-12359.00",
      "credit_card_owed": "359.00",
      "loan_owed": "12000.00",
      "net_worth": "24841.00",
      "liquid": "3231.00"
    },
    {
      "date": "2026-06-15",
      "cash": "15600.00",
      "investments": "21610.00",
      "total_assets": "37210.00",
      "credit_debt": "-12360.00",
      "credit_card_owed": "360.00",
      "loan_owed": "12000.00",
      "net_worth": "24850.00",
      "liquid": "3240.00"
    }
  ]
}
```

Snapshots are written once per account per day by `sync:plaid` and `sync:all` (a rerun on the same day updates the row), so history builds up from the first run.

### `GET /api/summary/monthly`

| Parameter    | Description                                                                            |
| ------------ | -------------------------------------------------------------------------------------- |
| `from`, `to` | `YYYY-MM`, inclusive. Default: the last 12 months ending this month. At most 36 months |

```json
{
  "from": "2026-05",
  "to": "2026-06",
  "months": [
    {
      "month": "2026-05",
      "income": "3000.00",
      "expenses": "-1560.00",
      "net": "1440.00"
    },
    {
      "month": "2026-06",
      "income": "3000.00",
      "expenses": "-1612.90",
      "net": "1387.10"
    }
  ]
}
```

Months with no activity are returned as zeros.

### `GET /api/cash`

No parameters (any parameter is rejected): always today in `APP_TIMEZONE`. Built on the same query as `/api/net-worth` for today, so `cash`, `as_of`, and the accounts counted are exactly the net worth's.

```json
{
  "as_of": "2026-06-15",
  "cash": "15600.00",
  "accounts": [
    {
      "id": "00000000-0000-4000-8000-200000000001",
      "name": "Acme Checking",
      "institution": "Acme Fake Bank",
      "type": "checking",
      "last4": "0001",
      "balance": "5600.00",
      "as_of": "2026-06-15",
      "stale": false,
      "first_transaction_date": "2026-04-30"
    }
  ],
  "cards_owed_total": "360.00",
  "cash_after_cards": "15240.00",
  "bills": [
    {
      "id": "00000000-0000-4000-8000-200000000003",
      "name": "Initech Card",
      "institution": "Initech Fake Credit",
      "last4": "0003",
      "owed": "360.00",
      "next_due_date": null,
      "days_until_due": null,
      "cash_after": "15240.00"
    }
  ]
}
```

- `accounts`: the cash accounts (`checking` and `savings`), with the display name, balance, snapshot date and `stale` as on `/api/net-worth`, plus `first_transaction_date`, the earliest posted (not pending) transaction, or `null`. It shows where an account's history starts, since months before then are incomplete.
- `bills`: credit cards whose `owed` is above zero, in **due-date order**: earliest `next_due_date` first, and cards with no due date (no due day set, or a closed card still listed today) last. Ties are ordered by name, then id. `owed`, `next_due_date` and `days_until_due` are the `/api/net-worth` values. Zero-balance and overpaid cards and loans are not listed.
- `cash_after` on each bill: cash left after paying that card and every card before it, in exact cents. It is an illustration of paying every card in due-date order from today's cash, with no income assumed, and it is not clamped at zero.
- `cards_owed_total`: the sum of `owed` over `bills`. It can differ from `credit_card_owed`, which nets overpaid cards in.
- `cash_after_cards = cash - cards_owed_total`, which is also the last bill's `cash_after`. Unlike `liquid`, loans are not subtracted.
- All amounts are current balances, not statement amounts: the statement amount due may be lower. All sums are done in the backend in integer cents (`be/src/finance/cash.ts`).
- **New endpoint and schema: the api and web must be deployed together.** A new web build calls `/api/cash`, which an older api answers with `not_found`, so the Cash tab would show an error.

### `GET /api/spending/categories`

| Parameter    | Description                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| `month`      | `YYYY-MM`; default the current month in `APP_TIMEZONE`                                                  |
| `from`, `to` | `YYYY-MM-DD`, inclusive. Use both, instead of `month`                                                   |
| `level`      | `top` (default) rolls detailed categories up into their top-level category; `detailed` keeps them apart |

```json
{
  "from": "2026-06-01",
  "to": "2026-06-30",
  "level": "top",
  "total": "-1612.90",
  "categories": [
    {
      "category_id": "00000000-0000-4000-8000-300000000004",
      "name": "Housing",
      "parent_id": null,
      "parent_name": null,
      "transactions": 1,
      "amount": "-1500.00"
    },
    {
      "category_id": null,
      "name": "Uncategorized",
      "parent_id": null,
      "parent_name": null,
      "transactions": 2,
      "amount": "-35.00"
    }
  ]
}
```

Expense transactions only, biggest spending first. `amount` is net of refunds. At the `detailed` level, `parent_id` and `parent_name` name the top-level category.

### `GET /api/transactions`

| Parameter       | Description                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------- |
| `limit`         | 1 to 200, default 50                                                                          |
| `cursor`        | The previous page's `next_cursor`, with the same `sort`                                       |
| `sort`          | `newest` (default), `amount_desc` (largest amount first), or `amount_asc` (smallest first)    |
| `from`, `to`    | `YYYY-MM-DD`, inclusive                                                                       |
| `account_id`    | An account id                                                                                 |
| `category_id`   | A category id; a top-level category also matches its child categories                         |
| `uncategorized` | `true` to return only rows with no category (see below). Can't be combined with `category_id` |
| `flow_type`     | `income`, `expense`, or `transfer`                                                            |

```json
{
  "items": [
    {
      "id": "00000000-0000-4000-8000-400000000013",
      "date": "2026-06-12",
      "amount": "-30.00",
      "description": "FAKE UNCATEGORIZED SHOP",
      "merchant": null,
      "account_id": "00000000-0000-4000-8000-200000000003",
      "account_name": "Initech Card",
      "account_institution": "Initech Fake Credit",
      "account_last4": "0003",
      "category_id": null,
      "category_name": null,
      "category_source": null,
      "flow_type": "expense",
      "pending": false
    }
  ],
  "next_cursor": "WyJuZXdlc3QiLG51bGwsIjIwMjYtMDYtMTIiLCIwMDAwMDAwMC0wMDAwLTQwMDAtODAwMC00MDAwMDAwMDAwMTMiXQ"
}
```

**Uncategorized rows.** `uncategorized=true` returns rows that have no category and are **not transfers**. Transfers (card payments, moves between your own accounts) never need a category, so they are not counted as "uncategorized"; find them with `flow_type=transfer`. This means `uncategorized=true&flow_type=transfer` matches nothing. Income, expenses, refunds, and pending rows with no category are all included. It combines with `from`, `to`, `account_id`, `flow_type`, and the cursor, and paging works the same. Only the value `true` is accepted (to turn it off, leave it out), and sending it together with `category_id` is a `400` (`fields`: `category_id` and `uncategorized`).

`account_name` is the account's display name (nickname if set), `account_institution` the institution's name, and `account_last4` the last four digits (or `null`), so a row can be labeled without a second request.

**Order.** `sort` picks the order; it never changes which rows match. Every order ends in a tiebreak, so it is total and paging never repeats or skips a row, even among rows with the same amount:

- `newest` (the default): date descending, then id descending.
- `amount_desc`: absolute amount descending, then date descending, then id descending. "Largest" means size, so a large refund or paycheck sorts next to a large purchase.
- `amount_asc`: absolute amount ascending (zero amounts first), then date descending, then id descending.

Amounts are compared as `numeric` in SQL, never as floats, and `amount` stays a signed string in every response.

**Cursor.** `next_cursor` is an opaque position: the sort, the last row's absolute amount (amount sorts only, as a numeric string), its date, and its id. Rows added or removed while someone is paging never repeat or skip a row. `next_cursor` is `null` on the last page. A cursor belongs to the sort that made it: sending it with a different `sort` (leaving `sort` out means `newest`) is a `400` with `fields` `cursor` and `sort`, so start again from the first page when the sort changes. A corrupt cursor is a `400` with `fields` `cursor` only. Cursors from before sorting existed still page as `newest`.

Pending rows and transfers are included in every order; pending rows are flagged and never counted in totals.

### `GET /api/transactions/summary`

Totals over **every** row a `/api/transactions` filter matches, not one page. It takes the same parameters, checked by the same rules (`from`, `to`, `account_id`, `category_id`, `uncategorized`, `flow_type`; a backwards range, `category_id` with `uncategorized`, a bad cursor, or an unknown parameter is a `400`). `limit`, `cursor`, and `sort` are accepted so the list's query string can be reused, and are ignored (a cursor is still checked, including against `sort`). The list and the summary share one filter builder (`transactionFilterWhere` in `be/src/db/queries/transactions.ts`), so they always cover the same rows.

```json
{
  "basis": "income_expense",
  "count": 11,
  "money_in": "6020.00",
  "money_out": "3202.90",
  "net": "2817.10",
  "excluded_pending": 1,
  "excluded_transfers": 2
}
```

- **What counts** (the dashboard rules): posted (not pending) rows that are not transfers. `count` is the number of rows counted.
- `money_in`: the sum of the positive amounts counted, so **refunds are money in**, along with income. `money_out`: the sum of the negative amounts counted, sent as a **positive** amount (before refunds). `net = money_in - money_out`, signed. All sums are done in SQL on `numeric` and returned as strings; an empty sum is `"0.00"`, never `null`.
- `excluded_pending`: matching pending rows (transfers included). `excluded_transfers`: matching posted transfers. Every matching row is in exactly one of `count`, `excluded_pending` and `excluded_transfers`.
- **Transfers only** (`flow_type=transfer`): `basis` is `"transfer"`. The posted transfers themselves are summed (money moved in, money moved out, net), as moves between your own accounts, never income or spending, so the summary is never a silent zero. `excluded_transfers` is then `0`. Otherwise `basis` is `"income_expense"`.
- A filter that matches nothing returns `"0.00"` for every amount and `0` for every count.
- Because `money_out` is gross, it is not the same figure as the Overview's spending (which nets refunds in). For the same rows, `net` equals income plus expenses.
- **New endpoint, with every field required in the web app's schema: the api and web must be deployed together.** An older api answers `not_found`, so the Transactions page's totals bar would show an error.

### `GET /api/holdings`

No parameters. Each active account's latest holdings (its newest `as_of`), biggest position first.

```json
{
  "total_market_value": "21610.00",
  "accounts": [
    {
      "account_id": "00000000-0000-4000-8000-200000000004",
      "account_name": "Globex Brokerage",
      "institution": "Globex Fake Brokerage",
      "account_type": "brokerage",
      "as_of": "2026-06-15",
      "synced_at": "2026-06-15T10:05:00.000Z",
      "prices_as_of": null,
      "total_market_value": "1610.00",
      "unpriced": 1,
      "positions": [
        {
          "symbol": "FAKEA",
          "security_name": "Fake Corp A",
          "security_type": "equity",
          "quantity": "10.00000000",
          "price": "100.00000000",
          "market_value": "1000.00",
          "cost_basis": "800.00",
          "price_as_of": "2026-06-15T14:32:00.000Z"
        }
      ]
    }
  ]
}
```

`unpriced` counts positions with no market value; they are left out of the totals.

**Times.** `as_of` is the date of the account's latest holdings. The time fields are ISO 8601 instants in UTC (`YYYY-MM-DDTHH:MM:SS.sssZ`). Each one is always present: `null` when it is unknown, never left out.

- `price_as_of` (each position): when the institution says the price was current (Plaid's `institution_price_datetime`, sent by only some institutions, often only for crypto). It is `null` when not sent, when Plaid sends a placeholder midnight-UTC time, or when the position has no price. Rows stored before this field existed stay `null` until the next sync.
- `prices_as_of` (each account): the **oldest** `price_as_of` among the account's priced positions. It is set only when every priced position has one, so it never claims prices are fresher than they are. Otherwise it is `null`.
- `synced_at` (each account, never `null`): when the sync last wrote this account's holdings (the newest `created_at` of the latest rows; each sync deletes and re-inserts the day's rows). It comes from `created_at`, so it works right away, also for rows stored before `price_as_of` existed.

The Holdings page shows "Prices as of …" when `prices_as_of` is set, and otherwise "Last synced …" from `synced_at`. Times are shown in `APP_TIMEZONE` with the zone's abbreviation. When an account's priced positions have different `price_as_of` values (for example crypto next to stocks), each row also shows its own price time.

## Fake data and tests

`be/src/db/seed/fakeData.ts` creates fake institutions, accounts of every type, categories, transactions (including a transfer pair, a refund, pending rows, and rows on both sides of a month boundary), 61 days of snapshots, and holdings. It refuses to run unless the database name contains `test` (or `allowNonTestDatabase: true` is passed) and refuses a database that already has accounts or transactions. API tests create a throwaway database named `pfd_test_api_<random>` on the local test Postgres, seed it, and drop it at the end.
