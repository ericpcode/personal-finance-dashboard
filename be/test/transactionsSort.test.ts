/**
 * Sorting the transactions list (newest, largest or smallest absolute amount
 * first), through the query and the route, against a throwaway local
 * Postgres. All names and amounts are fake. The expected order is worked out
 * here in BigInt cents and compared with every sort paged to the end at a
 * small page size, so equal amounts that straddle a page boundary are hit.
 */
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  CursorSortMismatchError,
  encodeCursor,
  listTransactions,
  TRANSACTION_SORTS,
  type TransactionItem,
  type TransactionSort,
  type TransactionsMatch,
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
const PAY = fakeId('cat', 3)
const PAIR = fakeId('pair', 1)

type Seed = {
  account: string
  date: string
  amount: string
  flow: 'income' | 'expense' | 'transfer'
  category?: string
  pending?: boolean
  pair?: string
}

const DATES = ['2031-01-03', '2031-01-09', '2031-01-17', '2031-01-28']

const SEEDS: Seed[] = [
  // 16 rows of the same size, money in and out, over four dates and both
  // accounts: the tiebreak (date desc, then id desc) decides their order.
  ...Array.from({ length: 16 }, (_, i) => ({
    account: i % 2 ? CARD : CHECKING,
    date: DATES[i % 4] as string,
    amount: i % 3 ? '-25.00' : '25.00',
    flow: (i % 3 ? 'expense' : 'income') as 'expense' | 'income',
    category: i % 3 ? GROCERY : PAY,
  })),
  // Another run of equal amounts, all on one date: id alone breaks the tie.
  ...Array.from({ length: 5 }, () => ({
    account: CHECKING,
    date: '2031-01-09',
    amount: '-7.30',
    flow: 'expense' as const,
    category: FOOD,
  })),
  // Zero amounts (no sign at all).
  { account: CHECKING, date: '2031-01-05', amount: '0.00', flow: 'expense' },
  { account: CARD, date: '2031-01-28', amount: '0.00', flow: 'expense' },
  // Refunds: positive expenses.
  {
    account: CARD,
    date: '2031-01-12',
    amount: '7.30',
    flow: 'expense',
    category: GROCERY,
  },
  { account: CARD, date: '2031-01-14', amount: '0.01', flow: 'expense' },
  // One cent apart, and 10x apart: numeric order, not text order.
  { account: CHECKING, date: '2031-01-15', amount: '-9.99', flow: 'expense' },
  { account: CHECKING, date: '2031-01-15', amount: '-10.00', flow: 'expense' },
  { account: CHECKING, date: '2031-01-16', amount: '100.00', flow: 'income' },
  {
    account: CHECKING,
    date: '2031-01-20',
    amount: '-999999999999.99',
    flow: 'expense',
    category: FOOD,
  },
  // A transfer pair (same size, both directions) stays in the list.
  {
    account: CHECKING,
    date: '2031-01-21',
    amount: '-25.00',
    flow: 'transfer',
    pair: PAIR,
  },
  {
    account: CARD,
    date: '2031-01-21',
    amount: '25.00',
    flow: 'transfer',
    pair: PAIR,
  },
  // Pending rows stay in the list too.
  {
    account: CARD,
    date: '2031-01-29',
    amount: '-25.00',
    flow: 'expense',
    pending: true,
  },
  {
    account: CHECKING,
    date: '2031-01-29',
    amount: '-3.00',
    flow: 'transfer',
    pending: true,
  },
]

/** Ids not in seed order, so id order never matches date or amount order. */
const idFor = (i: number) => fakeId('txn', ((i * 17) % 97) + 1)

beforeAll(async () => {
  ctx = await createThrowawayDb('txnsort')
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
    { id: PAY, name: 'Paycheck' },
  ])
  await ctx.db.insert(transactions).values(
    SEEDS.map((s, i) => ({
      id: idFor(i),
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

/** Absolute value in BigInt cents, from the API's string. */
const absCents = (amount: string) => {
  const c = BigInt(amount.replace('.', ''))
  return c < 0n ? -c : c
}
const cmp = (a: string | bigint, b: string | bigint) =>
  a < b ? -1 : a > b ? 1 : 0

/** The order each sort must give, worked out here (no SQL, no floats). */
function expectedOrder(
  items: TransactionItem[],
  sort: TransactionSort,
): string[] {
  // Lowercase canonical uuids order as text the way Postgres orders uuid.
  const newest = (a: TransactionItem, b: TransactionItem) =>
    cmp(b.date, a.date) || cmp(b.id, a.id)
  const sorted = [...items].sort((a, b) => {
    if (sort === 'newest') return newest(a, b)
    const byAmount = cmp(absCents(a.amount), absCents(b.amount))
    return (sort === 'amount_desc' ? -byAmount : byAmount) || newest(a, b)
  })
  return sorted.map((t) => t.id)
}

/** Every page of a sort, to the end, checking each cursor along the way. */
async function pageAll(
  match: TransactionsMatch,
  sort: TransactionSort,
  limit = 3,
) {
  const out: TransactionItem[] = []
  let cursor: string | undefined
  let pages = 0
  for (;;) {
    const page = await listTransactions(ctx.db, {
      ...match,
      sort,
      limit,
      cursor,
    })
    pages++
    expect(page.items.length).toBeLessThanOrEqual(limit)
    out.push(...page.items)
    if (!page.next_cursor) return { items: out, pages }
    cursor = page.next_cursor
    if (pages > 200) throw new Error('paging did not end')
  }
}

/** Every matching row in one request (more than the fixture holds). */
async function everyRow(match: TransactionsMatch) {
  const page = await listTransactions(ctx.db, { ...match, limit: 200 })
  expect(page.next_cursor).toBeNull()
  return page.items
}

describe('listTransactions sorting', () => {
  it.each(TRANSACTION_SORTS)(
    '%s: paged at 3 to the end, matches the BigInt order',
    async (sort) => {
      const all = await everyRow({})
      expect(all).toHaveLength(SEEDS.length)
      const { items, pages } = await pageAll({}, sort)
      expect(pages).toBeGreaterThan(5)
      const ids = items.map((t) => t.id)
      expect(new Set(ids).size).toBe(ids.length)
      expect(ids).toEqual(expectedOrder(all, sort))
    },
  )

  it.each(['amount_desc', 'amount_asc'] as const)(
    '%s: equal amounts run date desc, then id desc, across pages',
    async (sort) => {
      const { items } = await pageAll({}, sort)
      // Every 25.00-sized row, in the order the list gave them.
      const run = items.filter((t) => absCents(t.amount) === 2500n)
      // 16 seeded, the transfer pair, and the pending one.
      expect(run.length).toBe(19)
      for (let i = 1; i < run.length; i++) {
        const [a, b] = [run[i - 1]!, run[i]!]
        expect(a.date > b.date || (a.date === b.date && a.id > b.id)).toBe(true)
      }
      // Both signs are in the run: absolute size, not signed.
      expect(new Set(run.map((t) => t.amount))).toEqual(
        new Set(['25.00', '-25.00']),
      )
      // The single-date run of -7.30 orders by id alone (plus the refund).
      const sevens = items.filter((t) => absCents(t.amount) === 730n)
      expect(sevens.map((t) => t.id)).toEqual(expectedOrder(sevens, 'newest'))
    },
  )

  it('largest first starts with the largest money out; smallest first with zeros', async () => {
    const desc = await listTransactions(ctx.db, {
      limit: 1,
      sort: 'amount_desc',
    })
    expect(desc.items[0]?.amount).toBe('-999999999999.99')
    const asc = await listTransactions(ctx.db, { limit: 3, sort: 'amount_asc' })
    expect(asc.items.map((t) => t.amount)).toEqual(['0.00', '0.00', '0.01'])
    // Amounts stay strings, with the sign kept.
    expect(typeof asc.items[2]?.amount).toBe('string')
    // The cursor's sort key is not part of an item.
    expect(Object.keys(asc.items[0]!)).not.toContain('sort_key')
  })

  it('keeps pending rows and transfers in every sort', async () => {
    for (const sort of TRANSACTION_SORTS) {
      const { items } = await pageAll({}, sort)
      expect(items.filter((t) => t.pending)).toHaveLength(2)
      expect(items.filter((t) => t.flow_type === 'transfer')).toHaveLength(3)
    }
  })

  const FILTERS: [string, TransactionsMatch][] = [
    ['date range', { from: '2031-01-09', to: '2031-01-21' }],
    ['account', { accountId: CARD }],
    ['category (with children)', { categoryId: FOOD }],
    ['uncategorized', { uncategorized: true }],
    ['income', { flowType: 'income' }],
    ['expense', { flowType: 'expense' }],
    ['transfer', { flowType: 'transfer' }],
    [
      'combined',
      {
        from: '2031-01-03',
        to: '2031-01-17',
        accountId: CHECKING,
        flowType: 'expense',
      },
    ],
    ['no match', { from: '2032-01-01' }],
  ]
  describe.each(FILTERS)('with filter: %s', (_name, match) => {
    it.each(TRANSACTION_SORTS)(
      '%s pages the same rows in order',
      async (sort) => {
        const all = await everyRow(match)
        const { items } = await pageAll(match, sort, 2)
        expect(items.map((t) => t.id)).toEqual(expectedOrder(all, sort))
      },
    )
  })

  it('rejects a cursor made under another sort', async () => {
    const first = await listTransactions(ctx.db, {
      limit: 3,
      sort: 'amount_desc',
    })
    const cursor = first.next_cursor!
    for (const sort of ['newest', 'amount_asc'] as const) {
      await expect(
        listTransactions(ctx.db, { limit: 3, sort, cursor }),
      ).rejects.toThrow(CursorSortMismatchError)
    }
    // No sort given means newest, so an amount cursor is still refused.
    await expect(
      listTransactions(ctx.db, { limit: 3, cursor }),
    ).rejects.toThrow(CursorSortMismatchError)
  })
})

describe('GET /api/transactions?sort=', () => {
  const api = () =>
    request(
      createApp({
        db: ctx.db,
        timeZone: 'UTC',
        now: () => new Date('2031-03-01T12:00:00Z'),
      }),
    )

  async function walk(query: string) {
    const ids: string[] = []
    let url = `/api/transactions?limit=3&${query}`
    for (let n = 0; n < 200; n++) {
      const res = await api().get(url)
      expect(res.status).toBe(200)
      ids.push(...res.body.items.map((t: TransactionItem) => t.id))
      if (!res.body.next_cursor) return ids
      url = `/api/transactions?limit=3&${query}&cursor=${encodeURIComponent(res.body.next_cursor)}`
    }
    throw new Error('paging did not end')
  }

  it.each(TRANSACTION_SORTS)('walks %s to the end in order', async (sort) => {
    const all = await everyRow({})
    expect(await walk(`sort=${sort}`)).toEqual(expectedOrder(all, sort))
  })

  it('defaults to newest', async () => {
    const all = await everyRow({})
    expect(await walk('')).toEqual(expectedOrder(all, 'newest'))
  })

  it('combines sort with filters', async () => {
    const all = await everyRow({ accountId: CARD, flowType: 'expense' })
    expect(
      await walk(`sort=amount_asc&account_id=${CARD}&flow_type=expense`),
    ).toEqual(expectedOrder(all, 'amount_asc'))
  })

  it('answers 400 naming cursor and sort for a cursor from another sort', async () => {
    const first = await api().get('/api/transactions?limit=3&sort=amount_asc')
    const cursor = encodeURIComponent(first.body.next_cursor)
    for (const q of [
      `cursor=${cursor}`,
      `sort=newest&cursor=${cursor}`,
      `sort=amount_desc&cursor=${cursor}`,
    ]) {
      const res = await api().get(`/api/transactions?${q}`)
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('invalid_request')
      expect(res.body.error.fields).toEqual(['cursor', 'sort'])
    }
    // The summary checks the same rules.
    const summary = await api().get(
      `/api/transactions/summary?cursor=${cursor}`,
    )
    expect(summary.status).toBe(400)
    expect(summary.body.error.fields).toEqual(['cursor', 'sort'])
  })

  it('reads a legacy [date, id] cursor as newest only', async () => {
    const legacy = Buffer.from(
      JSON.stringify(['2031-01-17', idFor(0)]),
    ).toString('base64url')
    expect((await api().get(`/api/transactions?cursor=${legacy}`)).status).toBe(
      200,
    )
    const res = await api().get(
      `/api/transactions?sort=amount_desc&cursor=${legacy}`,
    )
    expect(res.status).toBe(400)
    expect(res.body.error.fields).toEqual(['cursor', 'sort'])
  })

  it('answers 400 for a corrupt amount cursor, naming only cursor', async () => {
    const bad = encodeCursor({
      sort: 'amount_desc',
      key: '25.00',
      date: '2031-01-17',
      id: idFor(0),
    }).slice(0, -3)
    const res = await api().get(
      `/api/transactions?sort=amount_desc&cursor=${bad}`,
    )
    expect(res.status).toBe(400)
    expect(res.body.error.fields).toEqual(['cursor'])
  })

  it.each(['largest', 'AMOUNT_DESC', '', 'amount'])(
    'rejects sort=%j',
    async (value) => {
      const res = await api().get(`/api/transactions?sort=${value}`)
      expect(res.status).toBe(400)
      expect(res.body.error.fields).toEqual(['sort'])
    },
  )

  it('rejects a repeated sort', async () => {
    const res = await api().get('/api/transactions?sort=newest&sort=amount_asc')
    expect(res.status).toBe(400)
  })

  it('summary accepts and ignores sort, and a matching cursor', async () => {
    const base = await api().get('/api/transactions/summary?flow_type=expense')
    expect(base.status).toBe(200)
    const first = await api().get(
      '/api/transactions?limit=3&sort=amount_desc&flow_type=expense',
    )
    for (const q of [
      'sort=newest',
      'sort=amount_desc',
      'sort=amount_asc',
      `sort=amount_desc&limit=3&cursor=${encodeURIComponent(first.body.next_cursor)}`,
    ]) {
      const res = await api().get(
        `/api/transactions/summary?flow_type=expense&${q}`,
      )
      expect(res.status).toBe(200)
      expect(res.body).toEqual(base.body)
    }
  })
})
