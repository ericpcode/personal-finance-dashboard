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

## Errors

Every error is `{ "error": { "code", "message", "fields"? } }` with a stable `code` and a generic `message`. `fields` (only for `invalid_request`) names the bad parameters, never their values. No stack traces, SQL, or data are returned or logged.

| Code              | HTTP | When                                                                  |
| ----------------- | ---- | --------------------------------------------------------------------- |
| `invalid_request` | 400  | A parameter is missing, malformed, out of range, or unknown           |
| `unauthorized`    | 401  | The token is missing or wrong (also sends `WWW-Authenticate: Bearer`) |
| `not_found`       | 404  | No such path, or a method other than GET                              |
| `internal_error`  | 500  | Anything else                                                         |

```json
{
  "error": {
    "code": "invalid_request",
    "message": "The request is not valid.",
    "fields": ["limit"]
  }
}
```

## Net worth mapping

| Bucket        | Account types                       | Notes                                      |
| ------------- | ----------------------------------- | ------------------------------------------ |
| `cash`        | `checking`, `savings`               | Savings includes money market, CD, and HSA |
| `investments` | `brokerage`, `retirement`, `crypto` | Latest balance snapshot                    |
| `credit_debt` | `credit`, `loan`                    | Negative                                   |
| `excluded`    | `other`                             | Listed in the breakdown, never counted     |

- `total_assets = cash + investments`
- `net_worth = total_assets + credit_debt`
- `liquid = cash + credit_debt`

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
  "total_assets": "37210.00",
  "credit_debt": "-12360.00",
  "net_worth": "24850.00",
  "liquid": "3240.00",
  "as_of": "2026-06-15",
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
      "stale": false
    }
  ]
}
```

`as_of` is the newest snapshot date counted (`null` with all-zero totals if there are no snapshots yet).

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
      "net_worth": "24841.00",
      "liquid": "3231.00"
    },
    {
      "date": "2026-06-15",
      "cash": "15600.00",
      "investments": "21610.00",
      "total_assets": "37210.00",
      "credit_debt": "-12360.00",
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
| `cursor`        | The previous page's `next_cursor`                                                             |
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
  "next_cursor": "WyIyMDI2LTA2LTEyIiwiMDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtNDAwMDAwMDAwMDEzIl0"
}
```

**Uncategorized rows.** `uncategorized=true` returns rows that have no category and are **not transfers**. Transfers (card payments, moves between your own accounts) never need a category, so they are not counted as "uncategorized"; find them with `flow_type=transfer`. This means `uncategorized=true&flow_type=transfer` matches nothing. Income, expenses, refunds, and pending rows with no category are all included. It combines with `from`, `to`, `account_id`, `flow_type`, and the cursor, and paging works the same. Only the value `true` is accepted (to turn it off, leave it out), and sending it together with `category_id` is a `400` (`fields`: `category_id` and `uncategorized`).

`account_name` is the account's display name (nickname if set), `account_institution` the institution's name, and `account_last4` the last four digits (or `null`), so a row can be labeled without a second request.

Newest first: by date descending, then id descending. The cursor is an opaque position (the last row's date and id), so rows added or removed while someone is paging never repeat or skip a row. `next_cursor` is `null` on the last page. Pending rows are included and flagged, and never counted in totals.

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
          "cost_basis": "800.00"
        }
      ]
    }
  ]
}
```

`unpriced` counts positions with no market value; they are left out of the totals.

## Fake data and tests

`be/src/db/seed/fakeData.ts` creates fake institutions, accounts of every type, categories, transactions (including a transfer pair, a refund, pending rows, and rows on both sides of a month boundary), 61 days of snapshots, and holdings. It refuses to run unless the database name contains `test` (or `allowNonTestDatabase: true` is passed) and refuses a database that already has accounts or transactions. API tests create a throwaway database named `pfd_test_api_<random>` on the local test Postgres, seed it, and drop it at the end.
