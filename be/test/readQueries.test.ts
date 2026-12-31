/**
 * The read-API query functions, against a seeded throwaway database on the
 * local test Postgres. All data is fake (see src/db/seed/fakeData.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { listAccounts } from '../src/db/queries/accounts.js'
import { getCash } from '../src/db/queries/cash.js'
import { listCategories } from '../src/db/queries/categories.js'
import type { Db } from '../src/db/queries/run.js'
import { getHoldings, pricesAsOf } from '../src/db/queries/holdings.js'
import { getNetWorth, getNetWorthHistory } from '../src/db/queries/netWorth.js'
import { getSpendingByCategory } from '../src/db/queries/spending.js'
import { getMonthlySummary } from '../src/db/queries/summary.js'
import {
  decodeCursor,
  encodeCursor,
  InvalidCursorError,
  InvalidFilterError,
  listTransactions,
  summarizeTransactions,
  type TransactionsFilter,
} from '../src/db/queries/transactions.js'
import { FAKE, fakeId } from '../src/db/seed/fakeData.js'
import { seedFakeDb } from './seedDb.js'
import type { createThrowawayDb } from './throwawayDb.js'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>
const A = FAKE.account
const C = FAKE.category

beforeAll(async () => {
  ctx = await seedFakeDb()
})
afterAll(async () => {
  await ctx?.drop()
})

describe('listAccounts', () => {
  it('returns active accounts with their latest balance and net worth bucket', async () => {
    const accounts = await listAccounts(ctx.db, { includeInactive: false })
    expect(accounts.map((a) => a.name)).toEqual([
      'Acme Auto Loan',
      'Acme Checking',
      'Acme Savings',
      'Globex Brokerage',
      'Globex Roth IRA',
      'Initech Card',
      'Initech Misc Asset',
    ])
    const checking = accounts.find((a) => a.id === A.checking)
    expect(checking).toMatchObject({
      institution: 'Acme Fake Bank',
      type: 'checking',
      last4: '0001',
      is_active: true,
      balance: '5600.00',
      balance_as_of: '2026-06-15',
      bucket: 'cash',
    })
    // Debt is negative, and loans have their own type.
    expect(accounts.find((a) => a.id === A.card)?.balance).toBe('-360.00')
    expect(accounts.find((a) => a.id === A.loan)).toMatchObject({
      type: 'loan',
      balance: '-12000.00',
      bucket: 'credit_debt',
    })
    expect(accounts.find((a) => a.id === A.misc)?.bucket).toBe('excluded')
  })

  it('includes inactive accounts only when asked', async () => {
    const all = await listAccounts(ctx.db, { includeInactive: true })
    const closed = all.find((a) => a.id === A.closed)
    expect(closed).toMatchObject({
      is_active: false,
      balance: '100.00',
      balance_as_of: '2026-05-31',
    })
    expect(all).toHaveLength(8)
  })

  it('never exposes more than the last four digits', async () => {
    const accounts = await listAccounts(ctx.db, { includeInactive: true })
    for (const a of accounts) {
      expect(a.last4 === null || /^\d{4}$/.test(a.last4)).toBe(true)
    }
  })
})

describe('getNetWorth', () => {
  it('maps accounts to buckets and totals them (investments use snapshots)', async () => {
    const nw = await getNetWorth(ctx.db, {
      date: '2026-06-15',
      today: '2026-06-15',
    })
    expect(nw).toMatchObject(FAKE.netWorthOnLastDay)
    expect(nw.as_of).toBe('2026-06-15')
    // Cash is in the investment accounts' balances once: brokerage cash is a
    // holding worth 500.00 and the snapshot (1610.00) already includes it.
    const brokerage = nw.accounts.find((a) => a.id === A.brokerage)
    expect(brokerage).toMatchObject({
      bucket: 'investments',
      balance: '1610.00',
      holdings_value: '1610.00',
    })
    expect(nw.investments).toBe('21610.00')
  })

  it('lists but never counts accounts of type other, and omits closed accounts today', async () => {
    const nw = await getNetWorth(ctx.db, {
      date: '2026-06-15',
      today: '2026-06-15',
    })
    expect(nw.accounts.find((a) => a.id === A.misc)).toMatchObject({
      bucket: 'excluded',
      balance: '250.00',
    })
    expect(nw.accounts.some((a) => a.id === A.closed)).toBe(false)
  })

  it('includes an inactive account on dates it was still reporting', async () => {
    const nw = await getNetWorth(ctx.db, {
      date: '2026-05-31',
      today: '2026-06-15',
    })
    expect(nw.accounts.some((a) => a.id === A.closed)).toBe(true)
    // checking 5450.00 + savings 10000.00 + closed 100.00
    expect(nw.cash).toBe('15550.00')
  })

  it('uses the latest snapshot on or before the date and flags stale ones', async () => {
    // Savings has no snapshots on May 10 to 12, so on May 11 it is from May 9.
    const nw = await getNetWorth(ctx.db, {
      date: '2026-05-11',
      today: '2026-06-15',
    })
    expect(nw.as_of).toBe('2026-05-11')
    const savings = nw.accounts.find((a) => a.id === A.savings)
    expect(savings).toMatchObject({ as_of: '2026-05-09', stale: true })
    expect(nw.accounts.find((a) => a.id === A.checking)?.stale).toBe(false)
    // Still counted at its last known balance: checking 5250.00 + savings
    // 10000.00 + the closed account's 100.00 (it reports until May 31).
    expect(nw.cash).toBe('15350.00')
  })

  it('returns zeros before any snapshot exists', async () => {
    const nw = await getNetWorth(ctx.db, {
      date: '2026-01-01',
      today: '2026-06-15',
    })
    expect(nw.as_of).toBeNull()
    expect(nw.accounts).toEqual([])
    expect(nw).toMatchObject({ net_worth: '0.00', liquid: '0.00' })
  })

  it('returns money as strings with two decimals', async () => {
    const nw = await getNetWorth(ctx.db, {
      date: '2026-06-15',
      today: '2026-06-15',
    })
    for (const key of [
      'cash',
      'investments',
      'total_assets',
      'credit_debt',
      'net_worth',
      'liquid',
    ] as const) {
      expect(typeof nw[key]).toBe('string')
      expect(nw[key]).toMatch(/^-?\d+\.\d{2}$/)
    }
  })
})

describe('getCash', () => {
  it('has the same cash total and cash accounts as getNetWorth', async () => {
    const today = '2026-06-15'
    const cash = await getCash(ctx.db, { today })
    const nw = await getNetWorth(ctx.db, { date: today, today })
    expect(cash.cash).toBe(nw.cash)
    expect(cash.as_of).toBe(nw.as_of)
    expect(cash.accounts.map((a) => a.id)).toEqual(
      nw.accounts.filter((a) => a.bucket === 'cash').map((a) => a.id),
    )
    const cents = (v: string) => BigInt(v.replace('.', ''))
    const sum = cash.accounts.reduce((s, a) => s + cents(a.balance), 0n)
    expect(sum).toBe(cents(cash.cash))
  })

  it('gives each cash account its first posted transaction date, or null', async () => {
    const cash = await getCash(ctx.db, { today: '2026-06-15' })
    const byId = new Map(cash.accounts.map((a) => [a.id, a]))
    expect(byId.get(A.checking)).toMatchObject({
      type: 'checking',
      balance: '5600.00',
      first_transaction_date: '2026-04-30',
    })
    expect(byId.get(A.savings)?.first_transaction_date).toBeNull()
  })

  it('takes card balances owed off cash (loans are not cards)', async () => {
    const cash = await getCash(ctx.db, { today: '2026-06-15' })
    expect(cash.cards_owed_total).toBe('360.00')
    // 15600.00 cash - 360.00 card; the 12000.00 loan is not subtracted.
    expect(cash.cash).toBe('15600.00')
    expect(cash.cash_after_cards).toBe('15240.00')
    expect(cash.bills.map((b) => b.id)).toEqual([A.card])
  })
})

describe('getNetWorthHistory', () => {
  it('returns one point per day, starting at the first snapshot', async () => {
    const points = await getNetWorthHistory(ctx.db, {
      from: '2026-04-10',
      to: '2026-04-17',
    })
    expect(points.map((p) => p.date)).toEqual(['2026-04-16', '2026-04-17'])
    expect(points[0]).toMatchObject({
      // checking 5000.00 + savings 10000.00 + closed account 100.00
      cash: '15100.00',
      investments: '21610.00',
      credit_debt: '-12300.00', // card -300.00, loan -12000.00
      net_worth: '24410.00',
    })
  })

  it('splits the last day like /net-worth', async () => {
    const points = await getNetWorthHistory(ctx.db, {
      from: '2026-06-15',
      to: '2026-06-15',
    })
    expect(points).toEqual([{ date: '2026-06-15', ...FAKE.netWorthOnLastDay }])
  })

  it('carries the last known balance across a missed snapshot', async () => {
    const points = await getNetWorthHistory(ctx.db, {
      from: '2026-05-09',
      to: '2026-05-13',
    })
    expect(points).toHaveLength(5)
    // Savings (10000.00) has no snapshot May 10 to 12 but is still counted:
    // checking + 10000.00 + the closed account's 100.00.
    expect(points.find((p) => p.date === '2026-05-10')?.cash).toBe('15340.00')
    expect(points.find((p) => p.date === '2026-05-12')?.cash).toBe('15360.00')
  })

  it('stops counting an inactive account after its last snapshot', async () => {
    const points = await getNetWorthHistory(ctx.db, {
      from: '2026-05-31',
      to: '2026-06-01',
    })
    expect(points.map((p) => p.cash)).toEqual(['15550.00', '15460.00'])
  })

  it('is consistent with getNetWorth on every day', async () => {
    const points = await getNetWorthHistory(ctx.db, {
      from: '2026-05-25',
      to: '2026-06-05',
    })
    for (const point of points) {
      const nw = await getNetWorth(ctx.db, {
        date: point.date,
        today: '2026-06-15',
      })
      expect(point).toMatchObject({
        cash: nw.cash,
        investments: nw.investments,
        credit_debt: nw.credit_debt,
        net_worth: nw.net_worth,
        liquid: nw.liquid,
      })
    }
  })
})

describe('getMonthlySummary', () => {
  it('sums income and expenses per month (signed) and excludes transfers and pending', async () => {
    const months = await getMonthlySummary(ctx.db, {
      from: '2026-04',
      to: '2026-06',
    })
    expect(months).toEqual([
      { month: '2026-04', income: '0.00', expenses: '-10.00', net: '-10.00' },
      {
        month: '2026-05',
        income: '3000.00',
        expenses: '-1560.00',
        net: '1440.00',
      },
      // The -400.00 transfer pair and the pending -9.99 are not counted; the
      // +20.00 refund nets against spending.
      {
        month: '2026-06',
        income: '3000.00',
        expenses: '-1612.90',
        net: '1387.10',
      },
    ])
  })

  it('puts the last day of a month in that month, not the next', async () => {
    const may = await getMonthlySummary(ctx.db, {
      from: '2026-05',
      to: '2026-05',
    })
    // 2026-05-31 rent (-1500.00) is in May; 2026-06-01 rent is in June.
    expect(may[0]?.expenses).toBe('-1560.00')
  })

  it('returns zero rows for months with no activity', async () => {
    const months = await getMonthlySummary(ctx.db, {
      from: '2026-01',
      to: '2026-03',
    })
    expect(months.map((m) => m.month)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
    ])
    expect(months.every((m) => m.net === '0.00')).toBe(true)
  })
})

describe('getSpendingByCategory', () => {
  const june = { from: '2026-06-01', to: '2026-06-30' }

  it('rolls detailed categories up to top level, expenses only', async () => {
    const s = await getSpendingByCategory(ctx.db, { ...june, level: 'top' })
    expect(s.categories.map((c) => [c.name, c.amount, c.transactions])).toEqual(
      [
        ['Housing', '-1500.00', 1],
        ['Food and Drink', '-77.90', 3],
        ['Uncategorized', '-35.00', 2],
      ],
    )
    expect(s.categories[0]?.category_id).toBe(C.housing)
    expect(s.categories[2]?.category_id).toBeNull()
    // Same as the monthly summary's June expenses: transfers, pending, and
    // income are excluded from both.
    expect(s.total).toBe('-1612.90')
  })

  it('can keep detailed categories apart', async () => {
    const s = await getSpendingByCategory(ctx.db, {
      ...june,
      level: 'detailed',
    })
    expect(s.categories.map((c) => [c.name, c.parent_name, c.amount])).toEqual([
      ['Rent', 'Housing', '-1500.00'],
      // -85.40 purchase and +20.00 refund
      ['Groceries', 'Food and Drink', '-65.40'],
      ['Uncategorized', null, '-35.00'],
      ['Restaurants', 'Food and Drink', '-12.50'],
    ])
  })

  it('honors the date range (inclusive) and returns an empty result for none', async () => {
    const one = await getSpendingByCategory(ctx.db, {
      from: '2026-05-31',
      to: '2026-05-31',
      level: 'top',
    })
    expect(one.categories.map((c) => c.amount)).toEqual(['-1500.00'])
    const none = await getSpendingByCategory(ctx.db, {
      from: '2026-01-01',
      to: '2026-01-31',
      level: 'top',
    })
    expect(none).toMatchObject({ total: '0.00', categories: [] })
  })
})

describe('listTransactions', () => {
  const all = { limit: 200 }

  it('returns newest first (date, then id) and flags pending rows', async () => {
    const page = await listTransactions(ctx.db, all)
    expect(page.items).toHaveLength(14)
    expect(page.next_cursor).toBeNull()
    const keys = page.items.map((t) => `${t.date}|${t.id}`)
    expect(keys).toEqual([...keys].sort().reverse())
    expect(page.items[0]).toMatchObject({
      date: '2026-06-12',
      id: fakeId('txn', 14),
    })
    const pending = page.items.filter((t) => t.pending)
    expect(pending.map((t) => t.id)).toEqual([fakeId('txn', 12)])
    const rent = page.items.find((t) => t.id === fakeId('txn', 3))
    expect(rent).toMatchObject({
      amount: '-1500.00',
      account_name: 'Acme Checking',
      category_name: 'Rent',
      flow_type: 'expense',
      pending: false,
    })
  })

  it('pages with a cursor and visits every row exactly once', async () => {
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await listTransactions(ctx.db, { limit: 4, cursor })
      seen.push(...page.items.map((t) => t.id))
      cursor = page.next_cursor ?? undefined
      pages++
    } while (cursor)
    expect(pages).toBe(4)
    expect(new Set(seen).size).toBe(14)
    const full = await listTransactions(ctx.db, all)
    expect(seen).toEqual(full.items.map((t) => t.id))
  })

  it('keeps the cursor stable when rows are added or removed between pages', async () => {
    const first = await listTransactions(ctx.db, { limit: 5 })
    const second = await listTransactions(ctx.db, {
      limit: 5,
      cursor: first.next_cursor ?? undefined,
    })
    // A new newest row, a new row in the middle of the old range, and a
    // deleted row already on page one.
    const extra = [fakeId('txn', 901), fakeId('txn', 902)]
    await ctx.pool.query(
      `insert into transactions (id, account_id, date, amount, description, source, external_id, flow_type)
       values ($1, $3, '2026-06-20', '-1.00', 'FAKE LATE', 'plaid', 'fake-ext-901', 'expense'),
              ($2, $3, '2026-06-03', '-2.00', 'FAKE MIDDLE', 'plaid', 'fake-ext-902', 'expense')`,
      [extra[0], extra[1], A.checking],
    )
    try {
      const after = await listTransactions(ctx.db, {
        limit: 5,
        cursor: first.next_cursor ?? undefined,
      })
      const afterIds = after.items.map((t) => t.id)
      // Rows at or before the cursor never reappear; rows already seen aren't repeated.
      for (const t of first.items) expect(afterIds).not.toContain(t.id)
      expect(afterIds).not.toContain(extra[0])
      // The page still starts exactly where the old second page started.
      expect(afterIds[0]).toBe(second.items[0]?.id)
    } finally {
      await ctx.pool.query('delete from transactions where id = any($1)', [
        extra,
      ])
    }
  })

  it('filters by date range (inclusive), account, flow type, and category', async () => {
    const day = await listTransactions(ctx.db, {
      ...all,
      from: '2026-06-01',
      to: '2026-06-01',
    })
    expect(day.items.map((t) => t.description).sort()).toEqual([
      'ACME LANDLORD',
      'ACME PAYROLL',
    ])
    const card = await listTransactions(ctx.db, { ...all, accountId: A.card })
    expect(card.items).toHaveLength(3)
    const transfers = await listTransactions(ctx.db, {
      ...all,
      flowType: 'transfer',
    })
    expect(transfers.items).toHaveLength(2)
    const exact = await listTransactions(ctx.db, {
      ...all,
      categoryId: C.groceries,
    })
    expect(exact.items).toHaveLength(3)
    // A top-level category also matches its children.
    const food = await listTransactions(ctx.db, { ...all, categoryId: C.food })
    expect(food.items).toHaveLength(6)
    const combined = await listTransactions(ctx.db, {
      ...all,
      accountId: A.checking,
      flowType: 'expense',
      from: '2026-06-01',
    })
    expect(combined.items.every((t) => t.account_id === A.checking)).toBe(true)
  })

  it('caps the page size', async () => {
    const page = await listTransactions(ctx.db, { limit: 100_000 })
    expect(page.items.length).toBeLessThanOrEqual(200)
  })

  it('round-trips cursors and rejects bad ones', () => {
    const at = {
      sort: 'newest' as const,
      key: null,
      date: '2026-06-12',
      id: fakeId('txn', 14),
    }
    expect(decodeCursor(encodeCursor(at))).toEqual(at)
    const big = { ...at, sort: 'amount_desc' as const, key: '12.50' }
    expect(decodeCursor(encodeCursor(big))).toEqual(big)
    const raw = (v: unknown) =>
      Buffer.from(JSON.stringify(v)).toString('base64url')
    // A cursor from before sorting existed reads as newest.
    expect(decodeCursor(raw([at.date, at.id]))).toEqual(at)
    for (const bad of [
      '',
      'not-base64!!',
      encodeCursor({ ...at, date: '2026-13-45' }),
      encodeCursor({ ...at, id: 'x; drop table' }),
      Buffer.from('[1,2]').toString('base64url'),
      raw(['2026-13-45', at.id]),
      raw(['oldest', null, at.date, at.id]),
      // newest takes no key; amount sorts need one, unsigned, two decimals.
      raw(['newest', '1.00', at.date, at.id]),
      raw(['amount_desc', null, at.date, at.id]),
      raw(['amount_desc', '-1.00', at.date, at.id]),
      raw(['amount_asc', '1.5', at.date, at.id]),
      raw(['amount_asc', 12.5, at.date, at.id]),
      raw(['amount_asc', '1e3', at.date, at.id]),
      raw(['amount_asc', '1234567890123.00', at.date, at.id]),
      raw(['amount_asc', "1.00'; --", at.date, at.id]),
      raw(['amount_desc', '1.00', '2026-06-12T00:00', at.id]),
      raw(['amount_desc', '1.00', at.date, at.id, 'extra']),
    ]) {
      expect(() => decodeCursor(bad)).toThrow(InvalidCursorError)
    }
  })
})

describe('summarizeTransactions on the seed (the docs/API.md example)', () => {
  it('counts posted income and expenses, refunds as money in', async () => {
    expect(await summarizeTransactions(ctx.db, {})).toEqual({
      basis: 'income_expense',
      count: 11,
      money_in: '6020.00',
      money_out: '3202.90',
      net: '2817.10',
      excluded_pending: 1,
      excluded_transfers: 2,
    })
  })
})

describe('listCategories', () => {
  it('returns every category as a flattened tree: parents before their children', async () => {
    const categories = await listCategories(ctx.db)
    expect(categories).toEqual([
      { id: C.food, name: 'Food and Drink', parent_id: null },
      { id: C.groceries, name: 'Groceries', parent_id: C.food },
      { id: C.restaurants, name: 'Restaurants', parent_id: C.food },
      { id: C.housing, name: 'Housing', parent_id: null },
      { id: C.rent, name: 'Rent', parent_id: C.housing },
      { id: C.income, name: 'Income', parent_id: null },
      { id: C.paycheck, name: 'Paycheck', parent_id: C.income },
    ])
  })

  it('exposes only id, name, and parent_id', async () => {
    for (const category of await listCategories(ctx.db)) {
      expect(Object.keys(category).sort()).toEqual(['id', 'name', 'parent_id'])
    }
  })

  it('orders by name ignoring case, keeping each parent with its children', async () => {
    const ids = [fakeId('cat', 901), fakeId('cat', 902), fakeId('cat', 903)]
    await ctx.pool.query(
      `insert into categories (id, name, parent_id) values
         ($1, 'apple', null), ($2, 'Zebra', null), ($3, 'banana', $1)`,
      ids,
    )
    try {
      const names = (await listCategories(ctx.db)).map((c) => c.name)
      expect(names).toEqual([
        'apple',
        'banana',
        'Food and Drink',
        'Groceries',
        'Restaurants',
        'Housing',
        'Rent',
        'Income',
        'Paycheck',
        'Zebra',
      ])
    } finally {
      // Children first: the parent reference restricts deletes.
      await ctx.pool.query('delete from categories where id = $1', [ids[2]])
      await ctx.pool.query('delete from categories where id = any($1)', [
        [ids[0], ids[1]],
      ])
    }
  })

  it('returns an empty list when there are no categories', async () => {
    // A stand-in handle whose query finds no rows.
    const none = {
      execute: () => Promise.resolve({ rows: [] }),
    } as unknown as Db
    const empty = await listCategories(none)
    expect(empty).toEqual([])
  })
})

describe('listTransactions: uncategorized filter', () => {
  const all = { limit: 200 }
  const extraIds = [901, 902, 903, 904].map((n) => fakeId('txn', n))

  /** Fake rows with no category: income, a pending expense, a refund, and a transfer. */
  async function addUncategorizedExtras() {
    await ctx.pool.query(
      `insert into transactions (id, account_id, date, amount, description, source, external_id, flow_type, pending)
       values ($1, $5, '2026-06-12', '2500.00', 'FAKE UNCATEGORIZED DEPOSIT', 'plaid', 'fake-ext-901', 'income', false),
              ($2, $5, '2026-06-12', '-7.00', 'FAKE UNCATEGORIZED PENDING', 'plaid', 'fake-ext-902', 'expense', true),
              ($3, $6, '2026-06-12', '15.00', 'FAKE UNCATEGORIZED REFUND', 'plaid', 'fake-ext-903', 'expense', false),
              ($4, $5, '2026-06-12', '-50.00', 'FAKE EXTRA TRANSFER', 'plaid', 'fake-ext-904', 'transfer', false)`,
      [...extraIds, A.checking, A.card],
    )
  }
  async function removeExtras() {
    await ctx.pool.query('delete from transactions where id = any($1)', [
      extraIds,
    ])
  }

  it('returns rows with no category, and leaves transfers out', async () => {
    const page = await listTransactions(ctx.db, { ...all, uncategorized: true })
    // Seed: two uncategorized expenses. The card-payment transfer legs also
    // have no category, but they are transfers, so they are not included.
    expect(page.items.map((t) => t.id)).toEqual([
      fakeId('txn', 14),
      fakeId('txn', 13),
    ])
    expect(page.items.every((t) => t.category_id === null)).toBe(true)
    expect(page.items.some((t) => t.flow_type === 'transfer')).toBe(false)
    const transfers = await listTransactions(ctx.db, {
      ...all,
      flowType: 'transfer',
    })
    expect(transfers.items.every((t) => t.category_id === null)).toBe(true)
  })

  it('includes income, refunds, and pending rows with no category, but never transfers', async () => {
    await addUncategorizedExtras()
    try {
      const everything = await listTransactions(ctx.db, all)
      const expected = everything.items
        .filter((t) => t.category_id === null && t.flow_type !== 'transfer')
        .map((t) => t.id)
      const page = await listTransactions(ctx.db, {
        ...all,
        uncategorized: true,
      })
      expect(page.items.map((t) => t.id)).toEqual(expected)
      expect(page.items.map((t) => t.description).sort()).toEqual([
        'FAKE UNCATEGORIZED DEPOSIT',
        'FAKE UNCATEGORIZED PENDING',
        'FAKE UNCATEGORIZED REFUND',
        'FAKE UNCATEGORIZED SHOP',
        'FAKE VENDING MACHINE',
      ])
      expect(page.items.find((t) => t.pending)?.description).toBe(
        'FAKE UNCATEGORIZED PENDING',
      )
      expect(page.items.map((t) => t.description)).not.toContain(
        'FAKE EXTRA TRANSFER',
      )
    } finally {
      await removeExtras()
    }
  })

  it('combines with the other filters', async () => {
    await addUncategorizedExtras()
    try {
      const ids = async (f: Partial<TransactionsFilter>) =>
        (
          await listTransactions(ctx.db, { ...all, uncategorized: true, ...f })
        ).items
          .map((t) => t.description)
          .sort()

      // Date range (inclusive): a day with none, and the day with them all.
      expect(await ids({ from: '2026-06-13' })).toEqual([])
      expect(await ids({ to: '2026-06-11' })).toEqual([])
      expect(await ids({ from: '2026-06-12', to: '2026-06-12' })).toHaveLength(
        5,
      )
      // Account.
      expect(await ids({ accountId: A.card })).toEqual([
        'FAKE UNCATEGORIZED REFUND',
        'FAKE UNCATEGORIZED SHOP',
        'FAKE VENDING MACHINE',
      ])
      expect(await ids({ accountId: A.checking })).toEqual([
        'FAKE UNCATEGORIZED DEPOSIT',
        'FAKE UNCATEGORIZED PENDING',
      ])
      // Flow type: income and expense work; transfers never match.
      expect(await ids({ flowType: 'income' })).toEqual([
        'FAKE UNCATEGORIZED DEPOSIT',
      ])
      expect(await ids({ flowType: 'expense' })).toHaveLength(4)
      expect(await ids({ flowType: 'transfer' })).toEqual([])
      // Several at once.
      expect(
        await ids({
          accountId: A.card,
          flowType: 'expense',
          from: '2026-06-12',
          to: '2026-06-12',
        }),
      ).toHaveLength(3)
    } finally {
      await removeExtras()
    }
  })

  it('pages with a cursor, in order, with no repeats and no gaps', async () => {
    await addUncategorizedExtras()
    try {
      const full = await listTransactions(ctx.db, {
        ...all,
        uncategorized: true,
      })
      expect(full.items).toHaveLength(5)
      for (const limit of [1, 2, 3]) {
        const seen: string[] = []
        let cursor: string | undefined
        let pages = 0
        do {
          const page = await listTransactions(ctx.db, {
            limit,
            cursor,
            uncategorized: true,
          })
          expect(page.items.length).toBeLessThanOrEqual(limit)
          seen.push(...page.items.map((t) => t.id))
          cursor = page.next_cursor ?? undefined
          pages++
        } while (cursor)
        expect(seen, `limit ${limit}`).toEqual(full.items.map((t) => t.id))
        expect(pages).toBe(Math.ceil(5 / limit))
      }
    } finally {
      await removeExtras()
    }
  })

  it('pages through rows that share a date using the id tie-break', async () => {
    // The seed's two uncategorized rows are on the same day.
    const first = await listTransactions(ctx.db, {
      limit: 1,
      uncategorized: true,
    })
    expect(first.items.map((t) => t.id)).toEqual([fakeId('txn', 14)])
    expect(first.next_cursor).not.toBeNull()
    const second = await listTransactions(ctx.db, {
      limit: 1,
      uncategorized: true,
      cursor: first.next_cursor ?? undefined,
    })
    expect(second.items.map((t) => t.id)).toEqual([fakeId('txn', 13)])
    expect(second.next_cursor).toBeNull()
  })

  it('does not change a query that leaves it out, and false-y is the same as unset', async () => {
    const unset = await listTransactions(ctx.db, all)
    const off = await listTransactions(ctx.db, { ...all, uncategorized: false })
    expect(off).toEqual(unset)
    expect(unset.items).toHaveLength(14)
  })

  it('refuses to combine with a specific category', async () => {
    await expect(
      listTransactions(ctx.db, {
        ...all,
        uncategorized: true,
        categoryId: C.food,
      }),
    ).rejects.toThrow(InvalidFilterError)
  })
})

describe('getHoldings', () => {
  it('returns each account’s newest holdings, grouped by account', async () => {
    const h = await getHoldings(ctx.db)
    expect(h.accounts.map((a) => a.account_name)).toEqual([
      'Globex Brokerage',
      'Globex Roth IRA',
    ])
    const brokerage = h.accounts[0]
    // The older (2026-06-14) FAKEA row is not included.
    expect(brokerage?.as_of).toBe('2026-06-15')
    expect(brokerage?.positions.map((p) => p.symbol)).toEqual([
      'FAKEA',
      'ID:fake-cash',
      'FAKEB',
      'FAKEC',
    ])
    expect(brokerage?.total_market_value).toBe('1610.00')
    expect(brokerage?.unpriced).toBe(1)
    expect(brokerage?.positions[0]).toMatchObject({
      quantity: '10.00000000',
      price: '100.00000000',
      market_value: '1000.00',
      cost_basis: '800.00',
    })
    expect(h.total_market_value).toBe('21610.00')
  })

  it('keeps quantities exact', async () => {
    const h = await getHoldings(ctx.db)
    expect(h.accounts[1]?.positions[0]?.quantity).toBe('100.12345678')
  })

  it('reports the sync time and, when every price has one, the price time', async () => {
    const h = await getHoldings(ctx.db)
    const [brokerage, roth] = h.accounts
    // The sync time comes from created_at, so rows with no price time get it.
    expect(brokerage?.synced_at).toBe('2026-06-15T10:05:00.000Z')
    // Mixed: FAKEA has a price time, FAKEB does not (an old-style null row).
    expect(brokerage?.prices_as_of).toBeNull()
    const pos = (s: string) => brokerage?.positions.find((p) => p.symbol === s)
    expect(pos('FAKEA')?.price_as_of).toBe('2026-06-15T14:32:00.000Z')
    expect(pos('FAKEB')?.price_as_of).toBeNull()
    expect(roth?.synced_at).toBe('2026-06-15T10:05:00.000Z')
    expect(roth?.prices_as_of).toBe('2026-06-14T20:00:00.000Z')
  })
})

describe('pricesAsOf', () => {
  const p = (price: string | null, price_as_of: string | null) => ({
    symbol: 'FAKE',
    security_name: null,
    security_type: null,
    quantity: '1.00000000',
    price,
    market_value: null,
    cost_basis: null,
    price_as_of,
  })

  it('is the oldest time when every priced position has one', () => {
    expect(
      pricesAsOf([
        p('1', '2026-06-15T14:32:00.000Z'),
        p('1', '2026-06-15T09:00:00.000Z'),
        // Unpriced positions do not count.
        p(null, null),
      ]),
    ).toBe('2026-06-15T09:00:00.000Z')
  })

  it('is null when any priced position has no time, or nothing is priced', () => {
    expect(
      pricesAsOf([p('1', '2026-06-15T14:32:00.000Z'), p('1', null)]),
    ).toBeNull()
    expect(pricesAsOf([p(null, null)])).toBeNull()
    expect(pricesAsOf([])).toBeNull()
  })
})
