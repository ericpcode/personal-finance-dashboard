# fe

Frontend for the personal finance dashboard: React + TypeScript built with Vite, styled with Tailwind CSS and shadcn/ui, charts with ECharts, routing with React Router, and data fetching with TanStack Query. It holds the dashboard and, later, the AI chat UI. Design notes are in [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md#frontend); the API it calls is in [`docs/API.md`](../docs/API.md).

## Scripts

Run these from `fe/`, or from the repo root with `npm --prefix fe run <script>`.

| Script                 | What it does                               |
| ---------------------- | ------------------------------------------ |
| `npm run dev`          | Start the Vite dev server (proxies `/api`) |
| `npm run build`        | Typecheck and build to `dist/`             |
| `npm run preview`      | Serve the built `dist/` locally            |
| `npm run test`         | Run tests once with Vitest (jsdom)         |
| `npm run lint`         | Lint with ESLint                           |
| `npm run typecheck`    | Run TypeScript without emitting            |
| `npm run format`       | Format with Prettier                       |
| `npm run format:check` | Check formatting without changing files    |

This project is separate from `be/`. Don't import source files across the two.

## Running it

1. Start the backend (`npm --prefix be run dev`). It listens on `127.0.0.1:3000` and needs `API_TOKEN` set in `be/.env` if you want auth (see `be/README.md`).
2. `npm run dev` here, then open the URL Vite prints. Vite forwards `/api` to the backend, so the backend needs no CORS.
3. Type the same token on the unlock screen.

No backend handy? Click **Try demo data** on the unlock screen, or run with `VITE_DEMO=true` (see below).

## Settings

Copy `.env.example` to `.env` if you need any of these. **Everything starting with `VITE_` is embedded in the built files and visible to anyone who can load the app, so never put a token, key, or password in one.**

| Variable            | Where it applies | What it does                                                                                                                               |
| ------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_API_BASE_URL` | build            | Origin of the API, only if it is not served from the same origin. Also added to the Content-Security-Policy and needs CORS on the backend. |
| `VITE_APP_TIMEZONE` | build            | IANA time zone that decides which month is "now" (default `America/New_York`). Keep it equal to the backend's `APP_TIMEZONE`.              |
| `VITE_DEMO`         | build and dev    | `true` builds a demo-only app: fake data, no network calls, no unlock screen.                                                              |
| `DEV_API_TARGET`    | dev server only  | Where `/api` is forwarded (default `http://127.0.0.1:3000`). Never bundled.                                                                |

## How unlock works

- The access token (the backend's `API_TOKEN`) is typed on the unlock screen. It is never bundled and never read from a `VITE_*` variable.
- It is verified first with a cheap call to `/api/accounts`. A wrong token says so; a server that cannot be reached says that instead.
- By default it is kept in `sessionStorage` (gone when the tab closes). Ticking **Remember on this device** keeps it in `localStorage` instead. Only do that on a device you trust.
- Any `401` from the API clears the token and cached data and returns to the unlock screen with a message. The **Lock** button does the same.
- Cached data is held in memory only and is never written to storage.
- This is a second layer behind Tailscale, not a real login (a password or passkey with a session cookie is on the roadmap).

## Demo mode

`VITE_DEMO=true`, or **Try demo data** on the unlock screen, serves fake accounts and round amounts from `src/demo/` through the same client interface as the real API, with no API calls. A "Demo data" banner is always visible. A test checks every demo response against the real response schemas so the two cannot drift. **Exit demo** returns to the unlock screen (a `VITE_DEMO` build has no way out).

## Overview page

Five cards, each fetching and failing on its own (skeleton, error with Try again, friendly empty state), so one broken endpoint never blanks the page. "This month" and "Income vs spending" share one `/api/summary/monthly` request, so they load and fail together.

| Card                    | Endpoint                   | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Net worth               | `/api/net-worth`           | Liquid (cash + brokerage and crypto) and Retirement headlines; cash and the investment parts (liquid, retirement, other when not zero) shown separately; "Credit card balance owed" (with its date; "overpaid" when a net credit) and "Loans owed" show the debt, with each credit card listed under it (institution, amount owed, and "Due <date>" in a stronger style when due within 7 days or today; "No due date set" when you have not entered a due day); "Cash after debt" is the old liquid number |
| Net worth allocation    | `/api/net-worth`           | A donut of cash, liquid investments, retirement, and other investments (only when not zero), from the same request as the Net worth card. A list beside it gives each bucket's amount and its percentage as text (one decimal, largest-remainder rounding so they total 100.0; "<0.1%" for a tiny non-zero bucket). Credit card debt is not a slice: "Credit card balance owed" is a separate line. A negative balance or all zeros shows a message instead of a chart.                                     |
| This month              | `/api/summary/monthly`     | Income, Spent (flipped to positive), Net, with last month beside it. No deltas or percentages (that would be money math). A month where refunds exceed spending shows a negative Spent marked "net refund"                                                                                                                                                                                                                                                                                                  |
| Income vs spending      | `/api/summary/monthly`     | Grouped bars for up to 12 months; empty months before the first activity are left out                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Top spending categories | `/api/spending/categories` | Top 8 plus Other. The month total above the bars is the API's `total`                                                                                                                                                                                                                                                                                                                                                                                                                                       |

- **"Which month is now"** comes from `APP_TIMEZONE` in `src/lib/time.ts` (default `America/New_York`). Dates are never parsed with `new Date("YYYY-MM-DD")`; date math goes through `Date.UTC` on parts.
- **Net worth history is parked, not deleted.** The card, its hook (`useNetWorthHistory`), schema and `/api/net-worth/history` stay in the repo and are tested (`NetWorthHistoryCard.test.tsx`), but the Overview does not render it or fetch it.
- **Top categories rules:** categories with no net spend (refunds exceeded spending) are left out of the top rows and of Other. Uncategorized is always its own labeled row; if it would fall into Other it takes the last top slot instead, so it is never hidden.
- **Charts:** one fixed color per series in every chart (`src/lib/chartColors.ts`, Okabe-Ito based, at least 4.5:1 against the card in light and dark, enforced by a test). Color is not the only cue: investments is dashed with square markers, spending bars are striped, and amounts are written at the end of the category bars. Tooltips and labels are formatted from the original money strings. Value-axis ticks are ECharts-generated numbers shown compactly (`$12k`) and are a rough guide only. Tooltips contain no inline `style` attributes, because the Content-Security-Policy forbids them.
- **Accessibility:** every chart has a descriptive `aria-label` and a visually hidden data table with every value. The hidden table is wrapped in an `sr-only` div (not the table itself, which would stretch the page sideways).
- **Bundle:** ECharts is loaded lazily as its own file the first time a chart is shown, so the unlock screen stays small.

## Holdings page

`/holdings` shows each account's latest positions from `/api/holdings`, with the last four digits and the balance joined in from `/api/accounts`.

- **Groups:** one collapsible group per account, titled like the transactions table ("Institution, Name ••1234", from `accountLabel`). The header is a button with `aria-expanded` and `aria-controls`; every group starts open and nothing is remembered. A group shows its position count, the "as of" date, and **Holdings value**, which is the API's `total_market_value` for that account, never a sum of the rows. The page total is the API's top-level total.
- **Positions:** a real table (Security, Type, Quantity, Price, Market value) that becomes stacked rows on phones, with no horizontal scroll at 375px. The security name falls back to the ticker, and an `ID:` symbol (Plaid's stand-in for a missing ticker) is never shown. A missing price or market value is a dash (with "No price" or "No market value" for screen readers), never `NaN` or `$0.00`. A group says how many positions have no price and so are not in its value.
- **Quantity and price are formatted from their strings** (`lib/decimal.ts`): up to 8 decimals, trailing zeros trimmed from quantities, at least two decimals on prices, every digit kept for very large values, never rounded. Money uses `formatMoney`.
- **Balance beside holdings value:** when `/api/accounts` has a balance for an account, it is shown next to the holdings value, with a note that brokerage cash is part of the balance but not of the holdings. No difference is computed. If `/api/accounts` fails, the page still works: a plainer label and no balance.
- **Chart:** the 10 largest positions by market value across all accounts, with the overview's bar chart, palette, lazy loading, and a hidden data table. Positions are ranked by comparing the market-value strings (`compareDecimal`), so nothing is added up. A note says how many smaller positions are not shown; there is no "Other" bar and there are no percentages. The same ticker in two accounts is two bars, named by account.
- **Not shown:** cost basis, gain/loss and percentages. The API returns a cost basis, but the page does not use it, and nothing is derived.
- **States:** skeleton (no digits), an error with Try again, "No holdings yet. They appear after the first investments sync.", and a note that these accounts are not cash.
- **Demo mode:** three fake accounts (stocks and an ETF, retirement funds, crypto with fractional quantities), one position with no price, and brokerage and crypto balances a little above their holdings value.

## Spending page

`/spending` shows one month of spending by category from `/api/spending/categories`.

- **Period:** a **Year** dropdown and a **Month** dropdown (native `<select>`s, since Safari desktop has no month input), with Previous and Next. The month list starts with **Whole year**; in that mode the arrows step by year, otherwise by month. Only the last 24 months are offered, so the first year may be partial, and nothing past the current month in `APP_TIMEZONE`. Changing the year keeps the same month where it exists. `?month=2026-05` selects a month and `?year=2025` a whole year (a month wins if both are given); a future or invalid value is clamped or ignored. A year is requested as `from`/`to` (January 1 to December 31) instead of `month`.
- **Bars:** the overview's chart, every category with net spend, biggest first. There is no top-8 cap and no "Other", so nothing is added up. A category whose refunds exceeded its spending is left out, with a note that the rows may not add up to the total. Uncategorized is its own labeled row. The "Total spent" figure is the API's `total`.
- **Drill-down:** the page loads the `top` and `detailed` levels. **Subcategories** (shown only where a category has some) lists that category's subcategories, with the parent's own total from the API and a link to all of its transactions. Spending recorded directly on the parent appears as "<name> (no subcategory)" with no link, because a category filter also matches subcategories. `?category=<id>` holds the drilled category; changing month returns to the top level. If the detailed level fails, the page still works without drill-down.
- **Links:** every row has **View transactions**, which opens `/transactions` filtered to the dates the page is showing (a month, or January 1 to December 31), that category, and `flow=expense`. Uncategorized uses the Uncategorized choice. The links are built with the Transactions page's own URL serializer, and a test reads them back with its parser.
- **Counts:** spending covers completed expenses only. Pending items and transfers are left out, so a category's transaction list can show a few more rows. The page says so.
- **Accessibility:** the chart has a descriptive label and a hidden data table; the visible list holds the links and buttons, since a canvas cannot.
- **States:** skeleton while loading (no digits), an error with Try again, "No spending recorded for this month." ("this year" in the year view), and the previous period stays on screen, dimmed, while the next one loads.
- **Demo mode:** all twelve months have fake spending that adds up to the demo monthly summary (a year adds up its months), with a drill-down (Housing, Food and Drink) and one month with a net-refund category. Months outside the twelve are empty.

## Transactions page

`/transactions` shows `/api/transactions` as a table: date, description, account, category, amount.

- **Rows:** "Pending", "Refund" (a positive expense), and "Transfer" are text labels, never color alone; transfers are muted. Amounts keep the API's sign, so money out has a visible minus; money in (income and refunds) has an explicit "+" and the green `--positive` theme token (4.5:1 or better in both themes). Pending and transfer amounts are muted. A row with no category says "Uncategorized".
- **Category text:** Plaid codes such as `PERSONAL_CARE_HAIR_AND_BEAUTY` are shown as "Personal care · Hair and beauty" by `categoryLabel()` in `src/lib/categoryLabel.ts`, in the table and in the category filter's labels. Display only: the option values and the API requests still use the category id. Where Plaid repeats the primary in the detail (`TRANSFER_OUT_TRANSFER_OUT_FROM_APPS`), the echo is dropped ("Transfer out · From apps"), unless that would leave nothing. The pill is one line with a maximum width and the full text in its tooltip. Readable names pass through unchanged. Spending and Overview still show stored names.
- **Paging:** 50 rows per request. **Load more** fetches the next page by cursor and stops when the API sends none. The page says "N transactions loaded" (never a total, since the API sends none), and nothing loads on scroll. A failed next page keeps the rows and offers Try again.
- **Filters:** dates (this month, last 30 days, last 90 days, this year, custom), account, category, and type. They live in the URL (`?range=30d&account=…&category=…&flow=expense`; custom adds `from` and `to`), so Back and reload keep them. Values are validated when read and invalid ones are ignored. A preset is stored by name and resolved to dates at request time in `APP_TIMEZONE`. A custom range that starts after it ends is flagged and not requested. Changing a filter starts again from the first page; the old rows stay on screen, dimmed, until the new ones arrive. **Clear filters** resets everything. There is no text search (it would only search the rows already loaded).
- **Category list:** `/api/categories` as a tree (a top-level category, "All X", and its subcategories), plus **Uncategorized**. That option sends `uncategorized=true`, which leaves transfers out (they never need a category; use Type: Transfer to see them). Choosing one replaces the other, because the API rejects both together.
- **Accounts:** `/api/accounts?include_inactive=true`, labeled "Institution, Name ••1234" (see Account labels below), in the table and in the filter. If the account or category list fails, the table still works and the control says so.
- **Phones:** each row becomes a card (date, description, amount, then account and category) with no sideways scrolling, and the filters fold behind a **Filters** button. Native selects and date inputs are used on purpose: they are accessible, work well on phones, and inject no styles under the CSP.
- **Demo mode:** about 155 fake transactions over several pages, including pending, transfers, refunds, uncategorized, and a long description, and the filters really filter them.

## Errors and diagnostics

The client turns every failed request into an `ApiError` (`src/api/errors.ts`) with a `kind`, and the screen shows a fixed sentence per kind. The backend contract is in `docs/API.md`.

| Kind               | Cause                               | What the screen says                                                | Retried?                       |
| ------------------ | ----------------------------------- | ------------------------------------------------------------------- | ------------------------------ |
| `unauthorized`     | 401                                 | Back to the unlock screen: "rejected or has expired"                | No                             |
| `bad_request`      | 400                                 | "The server rejected the request."                                  | No                             |
| `not_found`        | 404                                 | "The server does not have this endpoint… different versions."       | No                             |
| `server`           | 500, or any other unexpected status | "The server hit an unexpected error."                               | Twice                          |
| `unavailable`      | 503, `reason: schema_out_of_date`   | "The database needs an update. Run the migrations, then try again." | No (only a migration fixes it) |
| `unavailable`      | 503, `reason: database_unavailable` | "The server cannot reach its database right now."                   | Twice                          |
| `unavailable`      | 503, `reason: query_timeout`        | "The database took too long to answer."                             | Twice                          |
| `unavailable`      | 503, no reason                      | "The service is temporarily unavailable."                           | Twice                          |
| `network`          | The request never completed         | "Could not reach the server."                                       | Twice                          |
| `timeout`          | The 20 s limit passed               | "The server took too long to respond."                              | Twice                          |
| `invalid_response` | The body did not match the schema   | "The server sent data in an unexpected format."                     | No                             |

Each message is the main sentence ("Net worth could not be loaded.") plus a small muted line with the cause and, when the server sent one, `Reference 9f3c01ab`. The reference is the backend's `ref` (also its `X-Request-Id`): quote it to find the matching line in the backend log.

- **What is read from an error response:** only `code`, `reason` and `ref`. `code` and `reason` must be in the closed lists (and agree with the HTTP status; a `reason` only counts on a 503), and `ref` must be exactly 8 lowercase hex characters. The server's `message` and `fields` are never read, so nothing the server says can reach the screen or the console. An unknown value falls back to the generic text.
- **Console log:** one line for each failed attempt, for example `[api] request failed kind=unavailable status=503 code=service_unavailable reason=schema_out_of_date ref=9f3c01ab path=/accounts attempt=1`. It holds only the kind, status, code, reason, ref, endpoint path (no query string), and attempt number; a bad response also lists the failing field paths and Zod issue codes (`paths=net_worth issues=invalid_type`). `console.warn` for 4xx, `console.error` for 5xx, network failures, timeouts, and bad responses. Never logged: the token, headers, request or response bodies, query strings, the server's message or fields, Zod messages, or received values. The query client logs each attempt (it knows the attempt number); the HTTP client logs a 401, since locking the app clears the cache.
- **Simulating failures in demo mode:** add `?demo-error=<name>` to the URL when the demo starts (for example `/?demo-error=schema_out_of_date`). Names: `schema_out_of_date`, `database_unavailable`, `query_timeout`, `server`, `not_found`, `bad_request`, `network`, `timeout`, `bad_response`. Every demo request then fails that way, with the fake reference `0badc0de`. Only the demo client reads it; the real client ignores the URL (a test checks).

## Account labels

Everywhere an account is shown (the Transactions table and the account filter), it is written by one helper, `accountLabel()` in `src/lib/accountLabel.ts`: **"Institution, Name ••1234"**. The `name` the API sends is already the display name (the owner's nickname if one is set, else the bank's name; nicknames are set in the database, see `docs/DATABASE.md`), so the frontend never chooses between them. The helper only avoids repeating itself, and never changes stored data:

- A name that **already starts with the institution** (case-insensitive, ending on a word boundary) leaves the institution off: "Robinhood Credit Card" under "Robinhood" shows as "Robinhood Credit Card ••1234", not "Robinhood, Robinhood Credit Card". "Robinhoodie" does not match "Robinhood", and a name that only contains the institution later keeps the prefix.
- A name that **already contains the last four digits** as a run of exactly four ("Name **1234") does not get ••1234 added again.
- No last four digits means no mask. No institution means no prefix.

Transactions rows carry `account_institution` and `account_last4`, so the label does not depend on the account list loading.

## Layout

```
src/
  api/        typed client, Zod schemas, errors, query client and hooks
  auth/       AuthProvider (token and session state) and the unlock screen
  demo/       fake data behind the same client interface
  app/        shell (sidebar or top nav) and navigation
  features/   one folder per page (overview, transactions, spending, holdings)
  components/ Chart and ThemeToggle; ui/ holds the shadcn components
  lib/        money and date formatting, safe storage, ECharts setup
  security/   Content-Security-Policy builder
  theme/      light, dark, and system theme
```

## Conventions

- **Money is a string.** The API sends `"-12360.00"`; the frontend only formats it (`formatMoney`) and never does arithmetic on it: the backend computes totals. ESLint bans `Number()`, `parseFloat`, and `parseInt` in `src/`. Exceptions: `lib/chartNumber.ts` converts a value to feed a chart, and `lib/time.ts` does date arithmetic (not money). Expenses arrive negative; `flipSign` (a string operation) flips them for display only.
- **The one money-math exception is `sumMoney()`** in `lib/money.ts`: an exact sum in BigInt integer cents, used only for the "Other" bar of the spending chart, because the API returns every category but no rest-of-total. It throws on anything that is not a two-decimal money string. Do not use it for anything else; if a page needs a total, the backend should compute it.
- **Responses are validated** with Zod at the API boundary. A response in the wrong shape throws instead of rendering.
- **Never log** tokens, request headers, or response bodies. Error messages are generic.
- **shadcn/ui:** components live in `src/components/ui/`. Add one with `npx shadcn@latest add <name>`, then check where it landed (the CLI may need the files moved into `src/components/ui/`) and that it imports `cn` from `@/lib/utils`.
- **Charts:** register only the ECharts pieces a chart needs in `src/lib/echarts.ts`, then render `<Chart option={...} ariaLabel="..." />`.
- **Tests** sit next to their source (Vitest, Testing Library). No test calls a real API or uses real data; `fetch` is mocked.

## Content-Security-Policy

The production build gets a CSP `<meta>` tag allowing this origin only (plus `VITE_API_BASE_URL` if set), with no `unsafe-inline` or `unsafe-eval`. The host should also send `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer` as real headers, and fall back to `index.html` for client-side routes. In production, serve `dist/` and `/api` from the same origin. `fe/Dockerfile` builds that: an nginx image (`fe/nginx/`) with the build, the headers above (the CSP header line is generated from the same function as the `<meta>` tag by `scripts/writeCspHeader.ts`), the `index.html` fallback, and `/api` proxied to the `api` service. Build it with `docker build fe`; it is run by `deploy/docker-compose.yml` (see [`docs/DEPLOYMENT.md`](../docs/DEPLOYMENT.md)). Details in [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md#frontend-security).
