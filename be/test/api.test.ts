/**
 * The /api routes over HTTP (supertest), against a seeded throwaway database.
 * All data is fake. Covers validation, auth on and off, time zone buckets,
 * generic errors, and that money stays a string.
 */
import request from 'supertest'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { FAKE, fakeId } from '../src/db/seed/fakeData.js'
import { createApp } from '../src/http/app.js'
import { seedFakeDb } from './seedDb.js'
import type { createThrowawayDb } from './throwawayDb.js'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>
const TOKEN = 'fake-api-token-0123456789-abcdefghijklmnop'
// 12:00 in New York, on the last day of the seeded data.
const NOW = new Date('2026-06-15T16:00:00Z')

beforeAll(async () => {
  ctx = await seedFakeDb()
})
afterAll(async () => {
  await ctx?.drop()
})
afterEach(() => {
  vi.restoreAllMocks()
})

function api(
  options: { apiToken?: string; timeZone?: string; now?: Date } = {},
) {
  const app = createApp({
    db: ctx.db,
    apiToken: options.apiToken,
    timeZone: options.timeZone ?? 'America/New_York',
    now: () => options.now ?? NOW,
  })
  return request(app)
}

describe('GET /api/accounts', () => {
  it('lists active accounts, and inactive ones on request', async () => {
    const res = await api().get('/api/accounts')
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body.accounts).toHaveLength(7)
    expect(res.body.accounts[0]).toEqual({
      id: FAKE.account.loan,
      name: 'Acme Auto Loan',
      bank_name: 'Acme Auto Loan',
      type: 'loan',
      institution: 'Acme Fake Bank',
      last4: '0006',
      is_active: true,
      balance: '-12000.00',
      balance_as_of: '2026-06-15',
      bucket: 'credit_debt',
    })
    const all = await api().get('/api/accounts?include_inactive=true')
    expect(all.body.accounts).toHaveLength(8)
    const none = await api().get('/api/accounts?include_inactive=false')
    expect(none.body.accounts).toHaveLength(7)
  })
})

describe('GET /api/categories', () => {
  it('lists every category as { id, name, parent_id }, parents before children', async () => {
    const res = await api().get('/api/categories')
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(Object.keys(res.body)).toEqual(['categories'])
    expect(res.body.categories).toEqual([
      { id: FAKE.category.food, name: 'Food and Drink', parent_id: null },
      {
        id: FAKE.category.groceries,
        name: 'Groceries',
        parent_id: FAKE.category.food,
      },
      {
        id: FAKE.category.restaurants,
        name: 'Restaurants',
        parent_id: FAKE.category.food,
      },
      { id: FAKE.category.housing, name: 'Housing', parent_id: null },
      {
        id: FAKE.category.rent,
        name: 'Rent',
        parent_id: FAKE.category.housing,
      },
      { id: FAKE.category.income, name: 'Income', parent_id: null },
      {
        id: FAKE.category.paycheck,
        name: 'Paycheck',
        parent_id: FAKE.category.income,
      },
    ])
  })

  it('returns names and ids only: no counts, amounts, or rule patterns', async () => {
    const res = await api().get('/api/categories')
    for (const category of res.body.categories) {
      expect(Object.keys(category).sort()).toEqual(['id', 'name', 'parent_id'])
    }
    expect(res.text).not.toMatch(/amount|count|pattern|priority/i)
  })

  it('takes no parameters', async () => {
    for (const q of ['foo=bar', 'parent_id=1', 'include_inactive=true']) {
      const res = await api().get(`/api/categories?${q}`)
      expect(res.status, q).toBe(400)
      expect(res.body.error.code).toBe('invalid_request')
    }
  })

  it('serves GET only', async () => {
    const res = await api().post('/api/categories')
    expect(res.status).toBe(404)
  })
})

describe('GET /api/net-worth', () => {
  it('returns the totals, as_of, and the per-account breakdown', async () => {
    const res = await api().get('/api/net-worth')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      ...FAKE.netWorthOnLastDay,
      as_of: '2026-06-15',
    })
    expect(res.body.accounts).toHaveLength(7)
    expect(res.body.accounts[0]).toMatchObject({
      name: 'Acme Auto Loan',
      bucket: 'credit_debt',
      balance: '-12000.00',
      as_of: '2026-06-15',
      stale: false,
    })
  })

  it('keeps every money value a string', async () => {
    const res = await api().get('/api/net-worth')
    for (const key of [
      'cash',
      'investments',
      'investments_liquid',
      'investments_retirement',
      'investments_other',
      'liquid_assets',
      'total_assets',
      'credit_debt',
      'credit_card_owed',
      'loan_owed',
      'net_worth',
      'liquid',
    ]) {
      expect(typeof res.body[key]).toBe('string')
    }
    for (const a of res.body.accounts) {
      expect(typeof a.balance).toBe('string')
    }
    expect(res.text).not.toMatch(/"(cash|net_worth|balance)":-?\d/)
  })

  it('takes a date', async () => {
    const res = await api().get('/api/net-worth?date=2026-05-31')
    expect(res.body.cash).toBe('15550.00')
    expect(res.body.as_of).toBe('2026-05-31')
  })

  it('rejects bad dates', async () => {
    for (const q of [
      'date=2026-02-30',
      'date=June',
      'date=',
      'date=2026-06-15&date=2026-06-14',
    ]) {
      const res = await api().get(`/api/net-worth?${q}`)
      expect(res.status, q).toBe(400)
      expect(res.body.error.code).toBe('invalid_request')
    }
  })
})

describe('GET /api/net-worth/history', () => {
  it('defaults to the last 365 days ending today (in APP_TIMEZONE)', async () => {
    const res = await api().get('/api/net-worth/history')
    expect(res.status).toBe(200)
    expect(res.body.to).toBe('2026-06-15')
    expect(res.body.from).toBe('2025-06-16')
    // Data only exists from the first snapshot.
    expect(res.body.points[0].date).toBe('2026-04-16')
    expect(res.body.points.at(-1)).toEqual({
      date: '2026-06-15',
      ...FAKE.netWorthOnLastDay,
    })
    expect(res.body.points).toHaveLength(61)
  })

  it('takes from and to', async () => {
    const res = await api().get(
      '/api/net-worth/history?from=2026-06-14&to=2026-06-15',
    )
    expect(res.body.points.map((p: { date: string }) => p.date)).toEqual([
      '2026-06-14',
      '2026-06-15',
    ])
  })

  it('rejects ranges that run backwards or are too long', async () => {
    const backwards = await api().get(
      '/api/net-worth/history?from=2026-06-15&to=2026-06-01',
    )
    expect(backwards.status).toBe(400)
    const tooLong = await api().get(
      '/api/net-worth/history?from=2023-01-01&to=2026-06-15',
    )
    expect(tooLong.status).toBe(400)
    expect(tooLong.body.error.fields).toEqual(['from', 'to'])
    // Exactly the limit is fine.
    const limit = await api().get(
      '/api/net-worth/history?from=2024-06-14&to=2026-06-15',
    )
    expect(limit.status).toBe(200)
  })

  it('uses a lone `to` as the end of the default window', async () => {
    const res = await api().get('/api/net-worth/history?to=2026-04-20')
    expect(res.body.to).toBe('2026-04-20')
    expect(res.body.points).toHaveLength(5)
  })
})

describe('GET /api/summary/monthly', () => {
  it('defaults to the last 12 months ending this month', async () => {
    const res = await api().get('/api/summary/monthly')
    expect(res.status).toBe(200)
    expect(res.body.from).toBe('2025-07')
    expect(res.body.to).toBe('2026-06')
    expect(res.body.months).toHaveLength(12)
    expect(res.body.months.at(-1)).toEqual({
      month: '2026-06',
      income: '3000.00',
      expenses: '-1612.90',
      net: '1387.10',
    })
  })

  it('takes from and to months', async () => {
    const res = await api().get('/api/summary/monthly?from=2026-05&to=2026-06')
    expect(res.body.months.map((m: { month: string }) => m.month)).toEqual([
      '2026-05',
      '2026-06',
    ])
  })

  it('rejects bad months, backwards ranges, and more than 36 months', async () => {
    for (const q of [
      'from=2026-13',
      'to=June',
      'from=2026-06&to=2026-05',
      'from=2023-01&to=2026-06',
      'from=2026-06-01',
    ]) {
      const res = await api().get(`/api/summary/monthly?${q}`)
      expect(res.status, q).toBe(400)
    }
    const ok = await api().get('/api/summary/monthly?from=2023-07&to=2026-06')
    expect(ok.status).toBe(200)
    expect(ok.body.months).toHaveLength(36)
  })
})

describe('GET /api/spending/categories', () => {
  it('defaults to the current month in APP_TIMEZONE', async () => {
    const res = await api().get('/api/spending/categories')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      from: '2026-06-01',
      to: '2026-06-30',
      level: 'top',
      total: '-1612.90',
    })
    expect(res.body.categories.map((c: { name: string }) => c.name)).toEqual([
      'Housing',
      'Food and Drink',
      'Uncategorized',
    ])
  })

  it('takes a month, a range, and a level', async () => {
    const may = await api().get('/api/spending/categories?month=2026-05')
    expect(may.body).toMatchObject({
      from: '2026-05-01',
      to: '2026-05-31',
      total: '-1560.00',
    })
    const range = await api().get(
      '/api/spending/categories?from=2026-06-03&to=2026-06-04&level=detailed',
    )
    expect(range.body.categories.map((c: { name: string }) => c.name)).toEqual([
      'Groceries',
      'Restaurants',
    ])
    // February has no 29th in 2026: the month's last day is the 28th.
    const feb = await api().get('/api/spending/categories?month=2026-02')
    expect(feb.body.to).toBe('2026-02-28')
  })

  it('rejects mixed or partial ranges and unknown levels', async () => {
    for (const q of [
      'month=2026-06&from=2026-06-01&to=2026-06-30',
      'from=2026-06-01',
      'to=2026-06-30',
      'from=2026-06-30&to=2026-06-01',
      'level=deep',
      'month=2026-6',
    ]) {
      const res = await api().get(`/api/spending/categories?${q}`)
      expect(res.status, q).toBe(400)
    }
  })
})

describe('time zone buckets', () => {
  // 02:30 UTC on July 1 is 22:30 on June 30 in New York.
  const lateJune = new Date('2026-07-01T02:30:00Z')

  it('uses APP_TIMEZONE for "this month" and "today"', async () => {
    const ny = await api({ now: lateJune, timeZone: 'America/New_York' }).get(
      '/api/spending/categories',
    )
    expect(ny.body.from).toBe('2026-06-01')
    const utc = await api({ now: lateJune, timeZone: 'UTC' }).get(
      '/api/spending/categories',
    )
    expect(utc.body.from).toBe('2026-07-01')
    expect(utc.body.categories).toEqual([])

    const nyMonths = await api({
      now: lateJune,
      timeZone: 'America/New_York',
    }).get('/api/summary/monthly?from=2026-05')
    expect(nyMonths.body.to).toBe('2026-06')
    const tokyo = await api({
      now: new Date('2026-06-30T20:00:00Z'),
      timeZone: 'Asia/Tokyo',
    }).get('/api/summary/monthly?from=2026-05')
    expect(tokyo.body.to).toBe('2026-07')

    const nyHistory = await api({
      now: new Date('2026-06-16T01:00:00Z'),
      timeZone: 'America/New_York',
    }).get('/api/net-worth/history?from=2026-06-14')
    expect(nyHistory.body.to).toBe('2026-06-15')
    const utcHistory = await api({
      now: new Date('2026-06-16T01:00:00Z'),
      timeZone: 'UTC',
    }).get('/api/net-worth/history?from=2026-06-14')
    expect(utcHistory.body.to).toBe('2026-06-16')
  })

  it('never shifts plain dates: a transaction dated May 31 stays in May in every zone', async () => {
    for (const timeZone of ['UTC', 'America/New_York', 'Pacific/Auckland']) {
      const res = await api({ timeZone }).get(
        '/api/spending/categories?month=2026-05',
      )
      expect(res.body.total, timeZone).toBe('-1560.00')
    }
  })
})

describe('GET /api/transactions', () => {
  it('returns 50 per page by default, newest first, with pending flagged', async () => {
    const res = await api().get('/api/transactions')
    expect(res.status).toBe(200)
    expect(res.body.items).toHaveLength(14)
    expect(res.body.next_cursor).toBeNull()
    expect(res.body.items[0]).toEqual({
      id: fakeId('txn', 14),
      date: '2026-06-12',
      amount: '-5.00',
      description: 'FAKE VENDING MACHINE',
      merchant: null,
      account_id: FAKE.account.card,
      account_name: 'Initech Card',
      account_institution: 'Initech Fake Credit',
      account_last4: '0003',
      category_id: null,
      category_name: null,
      category_source: null,
      flow_type: 'expense',
      pending: false,
    })
    expect(
      res.body.items.find((t: { pending: boolean }) => t.pending),
    ).toMatchObject({
      description: 'FAKE CAFE PENDING',
    })
  })

  it('walks every page with the cursor', async () => {
    const ids: string[] = []
    let url = '/api/transactions?limit=5'
    for (let i = 0; i < 10; i++) {
      const res = await api().get(url)
      expect(res.status).toBe(200)
      ids.push(...res.body.items.map((t: { id: string }) => t.id))
      if (!res.body.next_cursor) break
      url = `/api/transactions?limit=5&cursor=${encodeURIComponent(res.body.next_cursor)}`
    }
    expect(ids).toHaveLength(14)
    expect(new Set(ids).size).toBe(14)
  })

  it('filters', async () => {
    const q = `from=2026-06-01&to=2026-06-30&account_id=${FAKE.account.checking}&category_id=${FAKE.category.food}&flow_type=expense`
    const res = await api().get(`/api/transactions?${q}`)
    expect(res.status).toBe(200)
    expect(
      res.body.items.map((t: { description: string }) => t.description).sort(),
    ).toEqual([
      'FAKE CAFE',
      'FAKE CAFE PENDING',
      'FAKE GROCERY MART',
      'FAKE GROCERY MART REFUND',
    ])
  })

  describe('uncategorized filter', () => {
    const descriptions = (res: {
      body: { items: { description: string }[] }
    }) => res.body.items.map((t) => t.description)

    it('returns rows with no category and leaves transfers out', async () => {
      const res = await api().get('/api/transactions?uncategorized=true')
      expect(res.status).toBe(200)
      expect(res.body.items.map((t: { id: string }) => t.id)).toEqual([
        fakeId('txn', 14),
        fakeId('txn', 13),
      ])
      expect(descriptions(res)).toEqual([
        'FAKE VENDING MACHINE',
        'FAKE UNCATEGORIZED SHOP',
      ])
      expect(
        res.body.items.every(
          (t: { category_id: unknown; category_name: unknown }) =>
            t.category_id === null && t.category_name === null,
        ),
      ).toBe(true)
      // The card-payment legs have no category either, but are transfers.
      const transfers = await api().get('/api/transactions?flow_type=transfer')
      expect(
        transfers.body.items.every(
          (t: { category_id: unknown }) => t.category_id === null,
        ),
      ).toBe(true)
      expect(descriptions(res)).not.toContain('FAKE CARD PAYMENT')
    })

    it('combines with date range, account, and flow type', async () => {
      const get = async (q: string) =>
        descriptions(
          await api().get(`/api/transactions?uncategorized=true&${q}`),
        )
      expect(await get('from=2026-06-12&to=2026-06-12')).toHaveLength(2)
      expect(await get('from=2026-06-13')).toEqual([])
      expect(await get(`account_id=${FAKE.account.card}`)).toHaveLength(2)
      expect(await get(`account_id=${FAKE.account.checking}`)).toEqual([])
      expect(await get('flow_type=expense')).toHaveLength(2)
      expect(await get('flow_type=income')).toEqual([])
      // Transfers are never "uncategorized", so this matches nothing.
      expect(await get('flow_type=transfer')).toEqual([])
      expect(
        await get(
          `account_id=${FAKE.account.card}&flow_type=expense&from=2026-06-01&to=2026-06-30`,
        ),
      ).toHaveLength(2)
    })

    it('walks pages with the cursor, in order, without repeats', async () => {
      const ids: string[] = []
      let url = '/api/transactions?uncategorized=true&limit=1'
      let pages = 0
      for (let i = 0; i < 5; i++) {
        const res = await api().get(url)
        expect(res.status).toBe(200)
        ids.push(...res.body.items.map((t: { id: string }) => t.id))
        pages++
        if (!res.body.next_cursor) break
        url = `/api/transactions?uncategorized=true&limit=1&cursor=${encodeURIComponent(res.body.next_cursor)}`
      }
      expect(pages).toBe(2)
      expect(ids).toEqual([fakeId('txn', 14), fakeId('txn', 13)])
    })

    it('keeps the filter when combined with a cursor from a filtered page', async () => {
      const first = await api().get(
        '/api/transactions?uncategorized=true&limit=1',
      )
      const next = await api().get(
        `/api/transactions?uncategorized=true&limit=5&cursor=${encodeURIComponent(first.body.next_cursor)}`,
      )
      expect(next.body.items.map((t: { id: string }) => t.id)).toEqual([
        fakeId('txn', 13),
      ])
      expect(next.body.next_cursor).toBeNull()
    })

    it('cannot be combined with a specific category', async () => {
      const res = await api().get(
        `/api/transactions?uncategorized=true&category_id=${FAKE.category.food}`,
      )
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('invalid_request')
      expect(res.body.error.fields.sort()).toEqual([
        'category_id',
        'uncategorized',
      ])
    })

    it('accepts only "true", and reports only the name', async () => {
      for (const value of ['false', '1', 'yes', 'TRUE', '']) {
        const res = await api().get(`/api/transactions?uncategorized=${value}`)
        expect(res.status, value).toBe(400)
        expect(res.body.error.fields).toEqual(['uncategorized'])
        expect(res.text).not.toMatch(/yes|TRUE/)
      }
      const repeated = await api().get(
        '/api/transactions?uncategorized=true&uncategorized=true',
      )
      expect(repeated.status).toBe(400)
    })
  })

  it('validates every parameter and reports only names', async () => {
    const bad: [string, string][] = [
      ['limit=0', 'limit'],
      ['limit=201', 'limit'],
      ['limit=abc', 'limit'],
      ['limit=1.5', 'limit'],
      ['limit=1&limit=2', 'limit'],
      ['from=2026-02-30', 'from'],
      ['to=nope', 'to'],
      ['account_id=not-a-uuid', 'account_id'],
      ['category_id=1', 'category_id'],
      ['flow_type=gift', 'flow_type'],
      ['cursor=garbage', 'cursor'],
      ['foo=bar', 'foo'],
    ]
    for (const [q, field] of bad) {
      const res = await api().get(`/api/transactions?${q}`)
      expect(res.status, q).toBe(400)
      expect(res.body.error.code).toBe('invalid_request')
      expect(res.body.error.fields).toContain(field)
      // Values the caller sent are never echoed.
      expect(res.text).not.toMatch(/not-a-uuid|gift|garbage|abc|2026-02-30/)
    }
    const backwards = await api().get(
      '/api/transactions?from=2026-06-30&to=2026-06-01',
    )
    expect(backwards.status).toBe(400)
    expect((await api().get('/api/transactions?limit=200')).status).toBe(200)
  })
})

describe('GET /api/holdings', () => {
  it('returns holdings grouped by account with market values', async () => {
    const res = await api().get('/api/holdings')
    expect(res.status).toBe(200)
    expect(res.body.total_market_value).toBe('21610.00')
    expect(res.body.accounts).toHaveLength(2)
    expect(res.body.accounts[0]).toMatchObject({
      account_name: 'Globex Brokerage',
      total_market_value: '1610.00',
      unpriced: 1,
      as_of: '2026-06-15',
      synced_at: '2026-06-15T10:05:00.000Z',
      prices_as_of: null,
    })
    expect(res.body.accounts[1]).toMatchObject({
      synced_at: '2026-06-15T10:05:00.000Z',
      prices_as_of: '2026-06-14T20:00:00.000Z',
    })
    expect(res.body.accounts[0].positions[0]).toMatchObject({
      symbol: 'FAKEA',
      quantity: '10.00000000',
      market_value: '1000.00',
      price_as_of: '2026-06-15T14:32:00.000Z',
    })
    // The new fields are always present: null, never left out.
    for (const account of res.body.accounts) {
      expect(account).toHaveProperty('prices_as_of')
      for (const position of account.positions) {
        expect(position).toHaveProperty('price_as_of')
      }
    }
  })

  it('takes no parameters', async () => {
    expect((await api().get('/api/holdings?x=1')).status).toBe(400)
  })
})

describe('access control', () => {
  it('leaves /api open when no token is set, and /health always open', async () => {
    expect((await api().get('/api/accounts')).status).toBe(200)
    expect((await api({ apiToken: TOKEN }).get('/health')).status).toBe(200)
  })

  it('requires the bearer token when one is set', async () => {
    const server = api({ apiToken: TOKEN })
    for (const path of [
      '/api/accounts',
      '/api/categories',
      '/api/net-worth',
      '/api/net-worth/history',
      '/api/summary/monthly',
      '/api/spending/categories',
      '/api/transactions',
      '/api/holdings',
    ]) {
      expect((await server.get(path)).status, path).toBe(401)
      expect(
        (await server.get(path).set('Authorization', 'Bearer wrong')).status,
        path,
      ).toBe(401)
      expect(
        (await server.get(path).set('Authorization', `Bearer ${TOKEN}`)).status,
        path,
      ).toBe(200)
    }
  })

  it('hides which paths exist from unauthenticated callers', async () => {
    const server = api({ apiToken: TOKEN })
    expect((await server.get('/api/nope')).status).toBe(401)
    expect(
      (await server.get('/api/nope').set('Authorization', `Bearer ${TOKEN}`))
        .status,
    ).toBe(404)
  })

  it('serves GET only', async () => {
    const server = api()
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      const res = await server[method]('/api/accounts')
      expect(res.status, method).toBe(404)
      expect(res.body.error.code).toBe('not_found')
    }
  })
})

describe('errors', () => {
  it('returns a generic 500 with no SQL, values, or stack, and logs none', async () => {
    const secret =
      'SELECT secret_column FROM hidden WHERE token = SUPER-SECRET-VALUE'
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = createApp({
      db: {
        execute: async () => {
          throw new Error(secret)
        },
      } as never,
    })
    for (const path of [
      '/api/accounts',
      '/api/categories',
      '/api/net-worth',
      '/api/holdings',
      '/api/transactions',
    ]) {
      const res = await request(broken).get(path)
      expect(res.status).toBe(500)
      expect(res.body).toEqual({
        error: {
          status: 500,
          code: 'internal_error',
          message: 'Something went wrong.',
          ref: expect.stringMatching(/^[0-9a-f]{8}$/),
        },
      })
      expect(res.text).not.toMatch(/SECRET|SELECT|secret_column|at .*\.ts/i)
    }
    const output = JSON.stringify(logged.mock.calls)
    expect(output).not.toMatch(/SECRET|SELECT|secret_column/i)
    // One structured line per request, at error level for a 500.
    expect(logged).toHaveBeenCalledTimes(5)
    expect(String(logged.mock.calls[0]?.[0])).toMatch(
      /^level=error time=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z method=GET route=\/api\/accounts status=500 code=internal_error ref=[0-9a-f]{8} ms=\d+/,
    )
  })

  it('returns not_found for unknown paths', async () => {
    const res = await api().get('/api/does-not-exist')
    expect(res.status).toBe(404)
    expect(res.body).toEqual({
      error: {
        status: 404,
        code: 'not_found',
        message: 'Not found.',
        ref: expect.stringMatching(/^[0-9a-f]{8}$/),
      },
    })
  })

  it('does not parse request bodies', async () => {
    const res = await api().post('/api/accounts').send({ token: 'x' })
    expect(res.status).toBe(404)
  })
})
