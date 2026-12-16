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

| Card                    | Endpoint                   | Notes                                                                                                                                                                                                                                                      |
| ----------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Net worth               | `/api/net-worth`           | Cash and investments separated; investments labeled not liquid                                                                                                                                                                                             |
| Net worth history       | `/api/net-worth/history`   | Net worth, cash, investments. Ranges: 30 days, 90 days, 1 year, **All (up to 2 years)**, which is the API's 731-day maximum. Fewer than 2 points shows "History builds daily, N day so far." instead of a chart; up to 60 points get a marker on every day |
| This month              | `/api/summary/monthly`     | Income, Spent (flipped to positive), Net, with last month beside it. No deltas or percentages (that would be money math). A month where refunds exceed spending shows a negative Spent marked "net refund"                                                 |
| Income vs spending      | `/api/summary/monthly`     | Grouped bars for up to 12 months; empty months before the first activity are left out                                                                                                                                                                      |
| Top spending categories | `/api/spending/categories` | Top 8 plus Other. The month total above the bars is the API's `total`                                                                                                                                                                                      |

- **"Which month is now"** comes from `APP_TIMEZONE` in `src/lib/time.ts` (default `America/New_York`). Dates are never parsed with `new Date("YYYY-MM-DD")`; date math goes through `Date.UTC` on parts.
- **Top categories rules:** categories with no net spend (refunds exceeded spending) are left out of the top rows and of Other. Uncategorized is always its own labeled row; if it would fall into Other it takes the last top slot instead, so it is never hidden.
- **Charts:** one fixed color per series in every chart (`src/lib/chartColors.ts`, Okabe-Ito based, at least 4.5:1 against the card in light and dark, enforced by a test). Color is not the only cue: investments is dashed with square markers, spending bars are striped, and amounts are written at the end of the category bars. Tooltips and labels are formatted from the original money strings. Value-axis ticks are ECharts-generated numbers shown compactly (`$12k`) and are a rough guide only. Tooltips contain no inline `style` attributes, because the Content-Security-Policy forbids them.
- **Accessibility:** every chart has a descriptive `aria-label` and a visually hidden data table with every value. The hidden table is wrapped in an `sr-only` div (not the table itself, which would stretch the page sideways).
- **Bundle:** ECharts is loaded lazily as its own file the first time a chart is shown, so the unlock screen stays small.

## Transactions page

`/transactions` shows `/api/transactions` as a table: date, description, account, category, amount.

- **Rows:** "Pending", "Refund" (a positive expense), and "Transfer" are text labels, never color alone; transfers are muted. Amounts keep the API's sign, so money out has a visible minus. A row with no category says "Uncategorized".
- **Paging:** 50 rows per request. **Load more** fetches the next page by cursor and stops when the API sends none. The page says "N transactions loaded" (never a total, since the API sends none), and nothing loads on scroll. A failed next page keeps the rows and offers Try again.
- **Filters:** dates (this month, last 30 days, last 90 days, this year, custom), account, category, and type. They live in the URL (`?range=30d&account=…&category=…&flow=expense`; custom adds `from` and `to`), so Back and reload keep them. Values are validated when read and invalid ones are ignored. A preset is stored by name and resolved to dates at request time in `APP_TIMEZONE`. A custom range that starts after it ends is flagged and not requested. Changing a filter starts again from the first page; the old rows stay on screen, dimmed, until the new ones arrive. **Clear filters** resets everything. There is no text search (it would only search the rows already loaded).
- **Category list:** `/api/categories` as a tree (a top-level category, "All X", and its subcategories), plus **Uncategorized**. That option sends `uncategorized=true`, which leaves transfers out (they never need a category; use Type: Transfer to see them). Choosing one replaces the other, because the API rejects both together.
- **Accounts:** `/api/accounts?include_inactive=true`, shown as "name ••1234". If the account or category list fails, the table still works and the control says so.
- **Phones:** each row becomes a card (date, description, amount, then account and category) with no sideways scrolling, and the filters fold behind a **Filters** button. Native selects and date inputs are used on purpose: they are accessible, work well on phones, and inject no styles under the CSP.
- **Demo mode:** about 155 fake transactions over several pages, including pending, transfers, refunds, uncategorized, and a long description, and the filters really filter them.

## Layout

```
src/
  api/        typed client, Zod schemas, errors, query client and hooks
  auth/       AuthProvider (token and session state) and the unlock screen
  demo/       fake data behind the same client interface
  app/        shell (sidebar or top nav), navigation, stub pages
  features/   one folder per page (overview, transactions)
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

The production build gets a CSP `<meta>` tag allowing this origin only (plus `VITE_API_BASE_URL` if set), with no `unsafe-inline` or `unsafe-eval`. The host should also send `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer` as real headers, and fall back to `index.html` for client-side routes. In production, serve `dist/` and `/api` from the same origin. Details in [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md#frontend-security).
