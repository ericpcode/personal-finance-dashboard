/**
 * The filtered transactions summary, through the query and the route, against
 * a throwaway local Postgres. All names and amounts are fake. More rows than
 * one page (the list caps a page at 200), fractional cents, refunds, pending
 * rows, transfers, and amounts near the numeric(14,2) limit.
 */
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  listTransactions,
  MAX_PAGE_SIZE,
  summarizeTransactions,
  type TransactionsMatch,
  type TransactionsSummary,
} from '../src/db/queries/transactions.js'
import {
  accounts,
  categories,
  institutions,
  transactions,
} from '../src/db/schema.js'
import { fakeId } from '../src/db/seed/fakeData.js'
import { createApp } from '../src/http/app.js'
import { createThrowawayDb } from './throwawayDb.js'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>
const INST = fakeId('inst', 1)
const CHECKING = fakeId('acct', 1)
const CARD = fakeId('acct', 2)
const FOOD = fakeId('cat', 1)
const GROCERY = fakeId('cat', 2) // child of FOOD
const INCOME = fakeId('cat', 3)
const PAIR = fakeId('pair', 1)
const BULK = 240 // more than one page
const HUGE = '999999999999.99' // the largest numeric(14,2)

type Seed = {
  account: string
  date: string
  amount: string
  flow: 'income' | 'expense' | 'transfer'
  category?: string
  pending?: boolean
  pair?: string
}

const SEEDS: Seed[] = [
  // 240 grocery rows of -0.10: 24.00 exactly (floats would drift).
  ...Array.from({ length: BULK }, (_, i) => ({
    account: CHECKING,
    date: `2031-01-${String(1 + (i % 28)).padStart(2, '0')}`,
    amount: '-0.10',
    flow: 'expense' as const,
    category: GROCERY,
  })),
  {
    account: CHECKING,
    date: '2031-01-15',
    amount: '1000.01',
    flow: 'income',
    category: INCOME,
  },
  // A refund: a positive expense, so it is money in.
  {
    account: CARD,
    date: '2031-02-01',
    amount: '0.01',
    flow: 'expense',
    category: GROCERY,
  },
  // Spent at the parent category itself.
  {
    account: CARD,
    date: '2031-02-02',
    amount: `-${HUGE}`,
    flow: 'expense',
    category: FOOD,
  },
  // Income with no category: the only uncategorized row.
  { account: CHECKING, date: '2031-02-03', amount: HUGE, flow: 'income' },
  // A transfer pair between the two accounts.
  {
    account: CHECKING,
    date: '2031-02-05',
    amount: '-500.00',
    flow: 'transfer',
    pair: PAIR,
  },
  {
    account: CARD,
    date: '2031-02-05',
    amount: '500.00',
    flow: 'transfer',
    pair: PAIR,
  },
  // Pending: never counted, but counted as excluded.
  {
    account: CHECKING,
    date: '2031-02-06',
    amount: '-9.99',
    flow: 'expense',
    category: GROCERY,
    pending: true,
  },
  {
    account: CHECKING,
    date: '2031-02-07',
    amount: '-1.00',
    flow: 'transfer',
    pending: true,
  },
]

beforeAll(async () => {
  ctx = await createThrowawayDb('txnsummary')
  await ctx.db
    .insert(institutions)
    .values({ id: INST, name: 'Acme Fake Bank', source: 'plaid' })
  await ctx.db.insert(accounts).values([
    {
      id: CHECKING,
      institutionId: INST,
      name: 'Acme Checking',
      type: 'checking',
    },
    { id: CARD, institutionId: INST, name: 'Acme Card', type: 'credit' },
  ])
  await ctx.db.insert(categories).values([
    { id: FOOD, name: 'Food and Drink' },
    { id: GROCERY, name: 'Groceries', parentId: FOOD },
    { id: INCOME, name: 'Income' },
  ])
  await ctx.db.insert(transactions).values(
    SEEDS.map((s, i) => ({
      id: fakeId('txn', i + 1),
      accountId: s.account,
      date: s.date,
      amount: s.amount,
      description: `FAKE ROW ${i + 1}`,
      categoryId: s.category ?? null,
      categorySource: s.category ? ('manual' as const) : null,
      pending: s.pending ?? false,
      source: 'plaid' as const,
      externalId: `fake-ext-${i + 1}`,
      flowType: s.flow,
      transferPairId: s.pair ?? null,
    })),
  )
})
afterAll(async () => {
  await ctx?.drop()
})

const summary = (match: TransactionsMatch) =>
  summarizeTransactions(ctx.db, match)

/** Every row the list returns for a filter, paging to the end. */
async function allListed(match: TransactionsMatch) {
  const out = []
  let cursor: string | undefined
  for (;;) {
    const page = await listTransactions(ctx.db, {
      ...match,
      limit: MAX_PAGE_SIZE,
      cursor,
    })
    out.push(...page.items)
    if (!page.next_cursor) return out
    cursor = page.next_cursor
  }
}

/** The summary worked out in the test from the listed rows, in BigInt cents. */
async function expectedFromList(
  match: TransactionsMatch,
): Promise<TransactionsSummary> {
  const items = await allListed(match)
  const transferBasis = match.flowType === 'transfer'
  const cents = (v: string) => BigInt(v.replace('.', ''))
  const money = (c: bigint) => {
    const neg = c < 0n
    const a = neg ? -c : c
    return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`
  }
  let inC = 0n
  let outC = 0n
  let count = 0
  let pending = 0
  let transfers = 0
  for (const t of items) {
    if (t.pending) pending++
    else if (t.flow_type === 'transfer' && !transferBasis) transfers++
    else {
      count++
      const c = cents(t.amount)
      if (c > 0n) inC += c
      else outC -= c
    }
  }
  return {
    basis: transferBasis ? 'transfer' : 'income_expense',
    count,
    money_in: money(inC),
    money_out: money(outC),
    net: money(inC - outC),
    excluded_pending: pending,
    excluded_transfers: transfers,
  }
}

describe('summarizeTransactions', () => {
  it('totals every matching row, past one page, in exact cents', async () => {
    expect(await summary({})).toEqual({
      basis: 'income_expense',
      count: BULK + 4,
      money_in: '1000000001000.01', // 1000.01 + 0.01 refund + HUGE
      money_out: '1000000000023.99', // 240 x 0.10 + HUGE
      net: '976.02',
      excluded_pending: 2,
      excluded_transfers: 2,
    })
  })

  it('filters by date range (inclusive)', async () => {
    expect(await summary({ from: '2031-02-01', to: '2031-02-28' })).toEqual({
      basis: 'income_expense',
      count: 3,
      money_in: '1000000000000.00',
      money_out: HUGE,
      net: '0.01',
      excluded_pending: 2,
      excluded_transfers: 2,
    })
  })

  it('filters by account', async () => {
    expect(await summary({ accountId: CARD })).toMatchObject({
      count: 2,
      money_in: '0.01',
      money_out: HUGE,
      net: '-999999999999.98',
      excluded_pending: 0,
      excluded_transfers: 1,
    })
  })

  it('filters by a top-level category, children included', async () => {
    expect(await summary({ categoryId: FOOD })).toMatchObject({
      count: BULK + 2,
      money_in: '0.01',
      money_out: '1000000000023.99',
      net: '-1000000000023.98',
      excluded_pending: 1,
      excluded_transfers: 0,
    })
  })

  it('puts refunds in money in (child category)', async () => {
    expect(await summary({ categoryId: GROCERY })).toMatchObject({
      count: BULK + 1,
      money_in: '0.01',
      money_out: '24.00',
      net: '-23.99',
    })
  })

  it('filters uncategorized rows (transfers never count as uncategorized)', async () => {
    expect(await summary({ uncategorized: true })).toMatchObject({
      count: 1,
      money_in: HUGE,
      money_out: '0.00',
      excluded_pending: 0,
      excluded_transfers: 0,
    })
  })

  it('filters by type income', async () => {
    expect(await summary({ flowType: 'income' })).toMatchObject({
      basis: 'income_expense',
      count: 2,
      money_in: '1000000001000.00',
      money_out: '0.00',
      net: '1000000001000.00',
    })
  })

  it('sums posted transfers on the transfer basis, never a silent zero', async () => {
    expect(await summary({ flowType: 'transfer' })).toEqual({
      basis: 'transfer',
      count: 2,
      money_in: '500.00',
      money_out: '500.00',
      net: '0.00',
      excluded_pending: 1,
      excluded_transfers: 0,
    })
  })

  it('combines filters', async () => {
    expect(
      await summary({
        accountId: CHECKING,
        categoryId: GROCERY,
        from: '2031-01-01',
        to: '2031-01-31',
      }),
    ).toMatchObject({
      count: BULK,
      money_in: '0.00',
      money_out: '24.00',
      net: '-24.00',
      excluded_pending: 0,
    })
  })

  it('returns zero strings and counts for a filter that matches nothing', async () => {
    expect(await summary({ from: '2030-01-01', to: '2030-12-31' })).toEqual({
      basis: 'income_expense',
      count: 0,
      money_in: '0.00',
      money_out: '0.00',
      net: '0.00',
      excluded_pending: 0,
      excluded_transfers: 0,
    })
  })

  it('agrees with the list for the same filters (one shared filter builder)', async () => {
    const filters: TransactionsMatch[] = [
      {},
      { from: '2031-01-10', to: '2031-02-05' },
      { accountId: CHECKING },
      { accountId: CARD, flowType: 'expense' },
      { categoryId: FOOD, from: '2031-01-20' },
      { categoryId: GROCERY, accountId: CHECKING },
      { uncategorized: true, accountId: CHECKING },
      { flowType: 'transfer', accountId: CARD },
      { flowType: 'expense', to: '2031-01-05' },
    ]
    for (const match of filters) {
      expect(await summary(match)).toEqual(await expectedFromList(match))
    }
  })

  it('puts every matching row in exactly one of the three counts', async () => {
    const s = await summary({})
    expect(s.count + s.excluded_pending + s.excluded_transfers).toBe(
      SEEDS.length,
    )
  })
})

describe('GET /api/transactions/summary', () => {
  const TOKEN = 'fake-api-token-0123456789-abcdefghijklmnop'
  const app = (apiToken?: string) =>
    request(
      createApp({
        db: ctx.db,
        apiToken,
        timeZone: 'UTC',
        now: () => new Date('2031-03-01T12:00:00Z'),
      }),
    )

  it('returns the summary, money as strings, never cached', async () => {
    const res = await app().get(
      `/api/transactions/summary?account_id=${CARD}&from=2031-02-01`,
    )
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toEqual(
      await summary({ accountId: CARD, from: '2031-02-01' }),
    )
    expect(typeof res.body.net).toBe('string')
  })

  it('is behind the same bearer auth', async () => {
    expect((await app(TOKEN).get('/api/transactions/summary')).status).toBe(401)
    const ok = await app(TOKEN)
      .get('/api/transactions/summary')
      .set('Authorization', `Bearer ${TOKEN}`)
    expect(ok.status).toBe(200)
  })

  it('ignores limit and cursor, and agrees with the list', async () => {
    const list = await app().get(
      `/api/transactions?account_id=${CHECKING}&limit=1`,
    )
    const cursor = list.body.next_cursor as string
    const plain = await app().get(
      `/api/transactions/summary?account_id=${CHECKING}`,
    )
    const paged = await app().get(
      `/api/transactions/summary?account_id=${CHECKING}&limit=1&cursor=${cursor}`,
    )
    expect(paged.status).toBe(200)
    expect(paged.body).toEqual(plain.body)
    expect(plain.body).toEqual(await expectedFromList({ accountId: CHECKING }))
  })

  it('validates like the list', async () => {
    const bad = [
      'from=2031-02-01&to=2031-01-01',
      `category_id=${FOOD}&uncategorized=true`,
      'flow_type=nope',
      'cursor=not-a-cursor',
      'unknown=1',
    ]
    for (const q of bad) {
      expect((await app().get(`/api/transactions/summary?${q}`)).status).toBe(
        400,
      )
    }
  })
})
