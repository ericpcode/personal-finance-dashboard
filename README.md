# Personal Finance Dashboard

[![CI](https://github.com/ericpcode/personal-finance-dashboard/actions/workflows/ci.yml/badge.svg)](https://github.com/ericpcode/personal-finance-dashboard/actions/workflows/ci.yml)

A private personal finance dashboard for one person. Scheduled jobs pull accounts, balances, transactions, and investments from Plaid into Postgres; a read-only API serves them to a React dashboard that is reachable only on the owner's Tailscale tailnet. An AI chat tab that answers questions from the same database queries is **planned, not built yet** (see [ROADMAP](docs/ROADMAP.md)).

Nothing in this app can move money: it only reads.

## Overview

```mermaid
flowchart LR
  plaid[Plaid API]
  csv[Bank CSV export]
  jobs[Scheduled jobs<br/>sync, alerts, backups]
  db[(Postgres)]
  api[Read-only API]
  web[React dashboard]
  ts[Tailscale<br/>tailnet only]
  you[Owner's devices]
  backups[Encrypted backups]
  offsite[Offsite copy<br/>add-only]
  discord[Discord alerts]

  plaid --> jobs
  csv --> jobs
  jobs --> db
  jobs --> backups
  backups --> offsite
  jobs --> discord
  db --> api
  api --> web
  web --> ts
  ts --> you
```

## Features

**Overview**: net worth with cash, liquid investments, retirement, and debt shown separately; credit cards owed with payment due dates; an allocation donut; this month against last month; income against spending for up to 12 months; top spending categories.

**Cash**: checking and savings balances with a total that matches the Overview, money in against money out for up to 12 months, and credit card balances owed in due-date order against cash on hand, including cash after paying all card balances.

**Transactions**: a filterable table (dates, account, category, type) with pending, refund, and transfer labels, cursor paging, and filters kept in the URL. When a filter is set, a totals bar shows money in, money out, the net and the count for the whole filtered set, not just the loaded rows.

**Spending**: spending by category for a month or a whole year, with drill-down into subcategories and links to the matching transactions.

**Holdings**: each investment account's latest positions, the largest positions across accounts, and when the prices or the sync were last updated.

Also:

- **Account nicknames** and **payment due days**, set by the owner and never overwritten by the sync ([DATABASE.md](docs/DATABASE.md)).
- **Alerts** to Discord for failed or stale syncs and backups, with fixed text and counts only, never data ([ALERTS.md](docs/ALERTS.md)).
- **Encrypted backups** of the database and the Plaid tokens, with a restore check and an add-only offsite copy ([DATABASE.md](docs/DATABASE.md), [OFFSITE.md](docs/OFFSITE.md)).
- **CSV import** to backfill a card's history where Plaid falls short ([IMPORT.md](docs/IMPORT.md)).
- **Demo mode** with fake data and no network calls.
- **Planned**: the AI chat tab, answering only from defined database queries.

## Tech stack

- Frontend: React, TypeScript, Vite, Tailwind CSS, shadcn/ui, ECharts, TanStack Query, React Router, Zod.
- Backend: Node 26, TypeScript, Express, Drizzle ORM, Plaid Node SDK.
- Database: Postgres on Neon; tests use a local Postgres in Docker.
- Hosting: Docker Compose with nginx and Tailscale on an always-on machine.
- Tooling: Vitest, ESLint, Prettier, GitHub Actions.

## Repository layout

| Folder | What is in it |
| --- | --- |
| [`fe/`](fe/) | Frontend project, with its own `package.json` and [README](fe/README.md) |
| [`be/`](be/) | Backend project: API, Plaid sync, jobs, migrations, with its own [README](be/README.md) |
| [`deploy/`](deploy/) | Docker Compose, Tailscale serve config, and job schedules for Linux and Windows |
| [`docs/`](docs/) | Design, setup, and operations notes |
| [`.github/`](.github/) | CI workflow, its helper scripts, and Dependabot |

`fe/` and `be/` are independent projects side by side; there is no root package.

## Docs

| Doc | About |
| --- | --- |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Design decisions and folder tree |
| [API.md](docs/API.md) | The read API: endpoints, fields, errors, auth |
| [DATABASE.md](docs/DATABASE.md) | Schema, ERD, setup, sync, rules, backups |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md) | Running the stack on the tailnet with Docker |
| [ALERTS.md](docs/ALERTS.md) | Discord alerts and their catalog |
| [IMPORT.md](docs/IMPORT.md) | CSV import |
| [OFFSITE.md](docs/OFFSITE.md) | Offsite backup copies |
| [CI.md](docs/CI.md) | The CI workflow and branch protection |
| [ROADMAP.md](docs/ROADMAP.md) | What is done and what is next |

## Quick start (demo, no secrets)

Needs Node 26 and npm. Demo mode uses fake data and makes no network calls, so no backend, database, or keys are needed.

```sh
npm --prefix fe install
npm --prefix fe run dev
```

Open the URL Vite prints and click **Try demo data** on the unlock screen.

To build an app that is demo-only (no unlock screen), set `VITE_DEMO=true`:

```sh
# bash
VITE_DEMO=true npm --prefix fe run dev
```

```powershell
# PowerShell
$env:VITE_DEMO = 'true'; npm --prefix fe run dev
```

The real stack (Plaid, Neon, Docker, Tailscale) is described in [DEPLOYMENT.md](docs/DEPLOYMENT.md) and [DATABASE.md](docs/DATABASE.md).

## Security model

- **Tailnet only.** The dashboard is served only on a Tailscale tailnet. No port is published to the internet or the local network, and Tailscale Funnel is never enabled; CI fails if the deploy files turn it on.
- **Bearer token.** Every API request needs a token (required in production), as a second layer behind Tailscale.
- **Plaid tokens encrypted at rest** in the database with AES-256-GCM. They never reach the frontend.
- **Encrypted backups.** Database and token backups are encrypted before they are written. The offsite copy can only add files: the upload code cannot delete or overwrite, and the storage key can be limited to the same.
- **No real data in the repo or CI.** Tests, fixtures, seeds, and demo mode use fake data; tests run against a local Postgres, never the real database. Secrets live only in gitignored env files or outside the repo.
- **Strict Content-Security-Policy** on the built frontend: only the app's own files, no inline scripts or `eval`.
- **Read-only with respect to money.** Nothing in the app can move funds.

## Contributing

This is a personal project and is not accepting contributions.
