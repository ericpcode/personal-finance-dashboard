/**
 * What is owed on credit cards and loans, through the real queries and the
 * real HTTP route, against a throwaway local Postgres. All names, dates and
 * amounts are fake. This database holds only the accounts made here.
 */
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getNetWorth, getNetWorthHistory } from '../src/db/queries/netWorth.js'
import { accounts, balanceSnapshots, institutions } from '../src/db/schema.js'
import { fakeId } from '../src/db/seed/fakeData.js'
import { createApp } from '../src/http/app.js'
import { createThrowawayDb } from './throwawayDb.js'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>

const INST = fakeId('inst', 1)
const A = {
  checking: fakeId('acct', 1),
  cardA: fakeId('acct', 2), // owes 120.50, synced on the last day
  cardB: fakeId('acct', 3), // owes 80.00, last synced two days earlier
  cardPaid: fakeId('acct', 4), // zero balance
  cardOver: fakeId('acct', 5), // overpaid by 30.00
  cardClosed: fakeId('acct', 6), // inactive, last snapshot long ago
  loan: fakeId('acct', 7), // owes 5000.00
}
const LAST = '2026-03-10'
const TWO_DAYS_BEFORE = '2026-03-08'
const LONG_AGO = '2026-01-05'

beforeAll(async () => {
  ctx = await createThrowawayDb('cardowed')
  await ctx.db.insert(institutions).values({
    id: INST,
    name: 'Acme Fake Bank',
    source: 'manual',
  })
  const acct = (
    id: string,
    name: string,
    type: 'checking' | 'credit' | 'loan',
    isActive = true,
  ) => ({ id, institutionId: INST, name, type, isActive })
  await ctx.db
    .insert(accounts)
    .values([
      acct(A.checking, 'Acme Checking', 'checking'),
      acct(A.cardA, 'Acme Card A', 'credit'),
      acct(A.cardB, 'Acme Card B', 'credit'),
      acct(A.cardPaid, 'Acme Card Paid', 'credit'),
      acct(A.cardOver, 'Acme Card Over', 'credit'),
      acct(A.cardClosed, 'Acme Card Closed', 'credit', false),
      acct(A.loan, 'Acme Loan', 'loan'),
    ])
  const snap = (accountId: string, date: string, balance: string) => ({
    accountId,
    date,
    balance,
  })
  await ctx.db
    .insert(balanceSnapshots)
    .values([
      snap(A.checking, LAST, '1000.00'),
      snap(A.cardA, TWO_DAYS_BEFORE, '-100.00'),
      snap(A.cardA, LAST, '-120.50'),
      snap(A.cardB, TWO_DAYS_BEFORE, '-80.00'),
      snap(A.cardPaid, LAST, '0.00'),
      snap(A.cardOver, LAST, '30.00'),
      snap(A.cardClosed, LONG_AGO, '-999.00'),
      snap(A.loan, LAST, '-5000.00'),
    ])
})
afterAll(async () => {
  await ctx?.drop()
})

// Exact integer cents from money strings (test code only).
const cents = (v: string): bigint => BigInt(v.replace('.', ''))

describe('getNetWorth: credit cards and loans', () => {
  it('sums the current card balances as an amount owed', async () => {
    const nw = await getNetWorth(ctx.db, { date: LAST, today: '2026-06-15' })
    // 120.50 + 80.00 + 0.00 - 30.00 (overpaid); the closed card is not counted.
    expect(nw.credit_card_owed).toBe('170.50')
    expect(nw.loan_owed).toBe('5000.00')
    expect(nw.credit_debt).toBe('-5170.50')
  })

  it('keeps the invariants, in exact cents', async () => {
    const nw = await getNetWorth(ctx.db, { date: LAST, today: '2026-06-15' })
    expect(cents(nw.credit_card_owed) + cents(nw.loan_owed)).toBe(
      -cents(nw.credit_debt),
    )
    expect(cents(nw.net_worth)).toBe(
      cents(nw.total_assets) + cents(nw.credit_debt),
    )
    expect(nw.net_worth).toBe('-4170.50')
    // liquid is unchanged: cash plus ALL debt, loans included.
    expect(nw.liquid).toBe('-4170.50')
  })

  it('reports the newest card snapshot date as credit_card_as_of', async () => {
    const nw = await getNetWorth(ctx.db, { date: LAST, today: '2026-06-15' })
    expect(nw.credit_card_as_of).toBe(LAST)
    // On the earlier day, only the older snapshots exist.
    const before = await getNetWorth(ctx.db, {
      date: TWO_DAYS_BEFORE,
      today: TWO_DAYS_BEFORE,
    })
    expect(before.credit_card_as_of).toBe(TWO_DAYS_BEFORE)
    expect(before.credit_card_owed).toBe('180.00') // 100.00 + 80.00
  })

  it('flags a card whose balance is older than the newest one', async () => {
    const nw = await getNetWorth(ctx.db, { date: LAST, today: '2026-06-15' })
    const b = nw.accounts.find((a) => a.id === A.cardB)
    expect(b).toMatchObject({ stale: true, balance: '-80.00' })
  })

  it('leaves out a closed card once its last snapshot is past, but counts it before', async () => {
    const early = await getNetWorth(ctx.db, { date: LONG_AGO, today: LONG_AGO })
    expect(early.credit_card_owed).toBe('999.00')
    const late = await getNetWorth(ctx.db, { date: LAST, today: '2026-06-15' })
    expect(late.accounts.find((a) => a.id === A.cardClosed)).toBeUndefined()
  })

  it('a zero-balance card adds nothing and an overpaid card reduces what is owed', async () => {
    const nw = await getNetWorth(ctx.db, { date: LAST, today: '2026-06-15' })
    expect(nw.accounts.find((a) => a.id === A.cardPaid)?.balance).toBe('0.00')
    expect(nw.accounts.find((a) => a.id === A.cardOver)?.balance).toBe('30.00')
  })

  it('shows a net credit as a negative owed figure (no clamping)', async () => {
    // Before anyone owes anything: only the overpaid card has a balance.
    const own = await createThrowawayDb('cardover')
    try {
      await own.db
        .insert(institutions)
        .values({ id: INST, name: 'Acme', source: 'manual' })
      await own.db.insert(accounts).values({
        id: A.cardOver,
        institutionId: INST,
        name: 'Acme Card Over',
        type: 'credit',
      })
      await own.db.insert(balanceSnapshots).values({
        accountId: A.cardOver,
        date: LAST,
        balance: '30.00',
      })
      const nw = await getNetWorth(own.db, { date: LAST, today: LAST })
      expect(nw.credit_card_owed).toBe('-30.00')
      expect(nw.credit_debt).toBe('30.00')
      expect(nw.net_worth).toBe('30.00')
    } finally {
      await own.drop()
    }
  })

  it('takes the card date from the cards only, not from newer loan or cash snapshots', async () => {
    const own = await createThrowawayDb('cardasof')
    try {
      await own.db
        .insert(institutions)
        .values({ id: INST, name: 'Acme', source: 'manual' })
      await own.db.insert(accounts).values([
        {
          id: A.checking,
          institutionId: INST,
          name: 'Acme Checking',
          type: 'checking',
        },
        {
          id: A.cardA,
          institutionId: INST,
          name: 'Acme Card A',
          type: 'credit',
        },
        { id: A.loan, institutionId: INST, name: 'Acme Loan', type: 'loan' },
      ])
      await own.db.insert(balanceSnapshots).values([
        { accountId: A.cardA, date: TWO_DAYS_BEFORE, balance: '-10.00' },
        { accountId: A.checking, date: LAST, balance: '1.00' },
        { accountId: A.loan, date: LAST, balance: '-2.00' },
      ])
      const nw = await getNetWorth(own.db, { date: LAST, today: LAST })
      expect(nw.as_of).toBe(LAST)
      expect(nw.credit_card_as_of).toBe(TWO_DAYS_BEFORE)
    } finally {
      await own.drop()
    }
  })

  it('with no cards: 0.00 owed and no as-of date', async () => {
    const own = await createThrowawayDb('nocards')
    try {
      const nw = await getNetWorth(own.db, { date: LAST, today: LAST })
      expect(nw.credit_card_owed).toBe('0.00')
      expect(nw.loan_owed).toBe('0.00')
      expect(nw.credit_card_as_of).toBeNull()
    } finally {
      await own.drop()
    }
  })
})

describe('getNetWorthHistory: every point keeps the invariants', () => {
  it('splits card and loan debt on each day, to the cent', async () => {
    const points = await getNetWorthHistory(ctx.db, {
      from: LONG_AGO,
      to: LAST,
    })
    expect(points.length).toBeGreaterThan(3)
    for (const p of points) {
      expect(cents(p.credit_card_owed) + cents(p.loan_owed), p.date).toBe(
        -cents(p.credit_debt),
      )
      expect(cents(p.net_worth), p.date).toBe(
        cents(p.total_assets) + cents(p.credit_debt),
      )
    }
    const last = points.at(-1)
    expect(last).toMatchObject({
      date: LAST,
      credit_card_owed: '170.50',
      loan_owed: '5000.00',
    })
    // The closed card was owed on its own days.
    expect(points[0]).toMatchObject({
      date: LONG_AGO,
      credit_card_owed: '999.00',
    })
  })
})

describe('GET /api/net-worth: the new fields', () => {
  const app = () =>
    createApp({
      db: ctx.db,
      apiToken: undefined,
      timeZone: 'America/New_York',
      now: () => new Date('2026-03-10T16:00:00Z'),
    })

  it('returns them as strings next to the old ones', async () => {
    const res = await request(app()).get('/api/net-worth')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      credit_debt: '-5170.50',
      credit_card_owed: '170.50',
      loan_owed: '5000.00',
      credit_card_as_of: LAST,
    })
    for (const key of ['credit_card_owed', 'loan_owed', 'credit_debt']) {
      expect(typeof res.body[key]).toBe('string')
    }
    expect(res.text).not.toMatch(/"(credit_card_owed|loan_owed)":-?\d/)
  })

  it('puts credit_card_owed and loan_owed on every history point', async () => {
    const res = await request(app()).get(
      `/api/net-worth/history?from=${LONG_AGO}&to=${LAST}`,
    )
    expect(res.status).toBe(200)
    for (const p of res.body.points) {
      expect(typeof p.credit_card_owed).toBe('string')
      expect(typeof p.loan_owed).toBe('string')
      expect(p).not.toHaveProperty('credit_card_as_of')
    }
  })
})
