/**
 * The investment split (liquid, retirement, other) through the real queries
 * and the real HTTP route, against a throwaway local Postgres. Every name and
 * amount is fake. This database gets one extra fake account of type
 * investment_other on top of the seed, so the "other" part is not zero.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../src/http/app.js'
import { FAKE, fakeId } from '../src/db/seed/fakeData.js'
import { getNetWorth, getNetWorthHistory } from '../src/db/queries/netWorth.js'
import { accounts, balanceSnapshots } from '../src/db/schema.js'
import { seedFakeDb } from './seedDb.js'
import type { createThrowawayDb } from './throwawayDb.js'
import request from 'supertest'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>
const OTHER = fakeId('acct', 9)

beforeAll(async () => {
  ctx = await seedFakeDb()
  await ctx.db.insert(accounts).values({
    id: OTHER,
    institutionId: fakeId('inst', 1),
    name: 'Acme Health Savings (fake)',
    type: 'investment_other',
    last4: '0009',
  })
  await ctx.db.insert(balanceSnapshots).values({
    accountId: OTHER,
    date: '2026-06-15',
    balance: '1234.56',
  })
})
afterAll(async () => {
  await ctx?.drop()
})

describe('getNetWorth with an "other" investment account', () => {
  it('counts it in investments and in no other part', async () => {
    const nw = await getNetWorth(ctx.db, {
      date: '2026-06-15',
      today: '2026-06-15',
    })
    expect(nw.investments_other).toBe('1234.56')
    expect(nw.investments_liquid).toBe(
      FAKE.netWorthOnLastDay.investments_liquid,
    )
    expect(nw.investments_retirement).toBe(
      FAKE.netWorthOnLastDay.investments_retirement,
    )
    // 21610.00 + 1234.56
    expect(nw.investments).toBe('22844.56')
    expect(nw.total_assets).toBe('38444.56')
    expect(nw.net_worth).toBe('26084.56')
  })

  it('does not change the liquid headline or cash after debt', async () => {
    const nw = await getNetWorth(ctx.db, {
      date: '2026-06-15',
      today: '2026-06-15',
    })
    expect(nw.liquid_assets).toBe(FAKE.netWorthOnLastDay.liquid_assets)
    expect(nw.liquid).toBe(FAKE.netWorthOnLastDay.liquid)
  })

  it('lists the account in the investments bucket', async () => {
    const nw = await getNetWorth(ctx.db, {
      date: '2026-06-15',
      today: '2026-06-15',
    })
    expect(nw.accounts.find((a) => a.id === OTHER)).toMatchObject({
      type: 'investment_other',
      bucket: 'investments',
      balance: '1234.56',
    })
  })

  it('the parts add up to the total on every day of the history', async () => {
    const points = await getNetWorthHistory(ctx.db, {
      from: '2026-04-16',
      to: '2026-06-15',
    })
    expect(points.length).toBeGreaterThan(0)
    const cents = (v: string) => Math.round(Number(v) * 100)
    for (const p of points) {
      expect(
        cents(p.investments_liquid) +
          cents(p.investments_retirement) +
          cents(p.investments_other),
      ).toBe(cents(p.investments))
      expect(cents(p.liquid_assets)).toBe(
        cents(p.cash) + cents(p.investments_liquid),
      )
    }
    expect(points.at(-1)?.investments_other).toBe('1234.56')
    // Before the account's first snapshot it contributes nothing.
    expect(points[0]?.investments_other).toBe('0.00')
  })
})

describe('GET /api/net-worth (the split, over HTTP)', () => {
  it('returns every new field as a string next to the old ones', async () => {
    const app = createApp({
      db: ctx.db,
      apiToken: undefined,
      timeZone: 'America/New_York',
      now: () => new Date('2026-06-15T16:00:00Z'),
    })
    const res = await request(app).get('/api/net-worth?date=2026-06-15')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      investments: '22844.56',
      investments_liquid: '1610.00',
      investments_retirement: '20000.00',
      investments_other: '1234.56',
      liquid_assets: '17210.00',
      liquid: '3240.00',
      cash: '15600.00',
    })
    expect(res.text).not.toMatch(/"investments_[a-z]+":-?\d/)
  })
})
