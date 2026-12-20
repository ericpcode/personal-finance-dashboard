/**
 * Card due dates through the real query and route, against a throwaway local
 * Postgres. All names, dates and amounts are fake.
 */
import { eq } from 'drizzle-orm'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getNetWorth } from '../src/db/queries/netWorth.js'
import { accounts, balanceSnapshots, institutions } from '../src/db/schema.js'
import { fakeId } from '../src/db/seed/fakeData.js'
import { createApp } from '../src/http/app.js'
import { upsertPlaidAccount } from '../src/plaid/accounts.js'
import { createThrowawayDb } from './throwawayDb.js'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>
const INST = fakeId('inst', 1)
const TODAY = '2031-04-10'
const A = {
  due20: fakeId('acct', 1), // owes 100.00, due day 20
  due10: fakeId('acct', 2), // owes 50.00, due day 10 (today)
  due31: fakeId('acct', 3), // owes 10.00, due day 31 (April has 30)
  unset: fakeId('acct', 4), // owes 20.00, no due day
  zero: fakeId('acct', 5), // 0.00, due day set
  over: fakeId('acct', 6), // overpaid 5.00, due day set
  closed: fakeId('acct', 7), // inactive, due day set, still owes
  loan: fakeId('acct', 8), // loan, due day (cannot be set normally)
  checking: fakeId('acct', 9),
}

beforeAll(async () => {
  ctx = await createThrowawayDb('duedates')
  await ctx.db
    .insert(institutions)
    .values({ id: INST, name: 'Acme Fake Bank', source: 'manual' })
  const acct = (
    id: string,
    name: string,
    type: 'credit' | 'loan' | 'checking',
    over: { due?: number; active?: boolean } = {},
  ) => ({
    id,
    institutionId: INST,
    name,
    type,
    paymentDueDay: over.due ?? null,
    isActive: over.active ?? true,
  })
  await ctx.db
    .insert(accounts)
    .values([
      acct(A.due20, 'Acme Card 20', 'credit', { due: 20 }),
      acct(A.due10, 'Acme Card 10', 'credit', { due: 10 }),
      acct(A.due31, 'Acme Card 31', 'credit', { due: 31 }),
      acct(A.unset, 'Acme Card Unset', 'credit'),
      acct(A.zero, 'Acme Card Zero', 'credit', { due: 5 }),
      acct(A.over, 'Acme Card Over', 'credit', { due: 5 }),
      acct(A.closed, 'Acme Card Closed', 'credit', { due: 5, active: false }),
      acct(A.loan, 'Acme Loan', 'loan', { due: 5 }),
      acct(A.checking, 'Acme Checking', 'checking', { due: 5 }),
    ])
  const snap = (accountId: string, balance: string) => ({
    accountId,
    date: TODAY,
    balance,
  })
  await ctx.db.insert(balanceSnapshots).values([
    snap(A.due20, '-100.00'),
    snap(A.due10, '-50.00'),
    snap(A.due31, '-10.00'),
    snap(A.unset, '-20.00'),
    snap(A.zero, '0.00'),
    snap(A.over, '5.00'),
    // The closed card's last snapshot is today, so it is still listed today.
    snap(A.closed, '-70.00'),
    snap(A.loan, '-900.00'),
    snap(A.checking, '10.00'),
  ])
})
afterAll(async () => {
  await ctx?.drop()
})

const byId = async (date = TODAY, today = TODAY) => {
  const nw = await getNetWorth(ctx.db, { date, today })
  return new Map(nw.accounts.map((a) => [a.id, a]))
}
const due = (a?: {
  next_due_date: string | null
  days_until_due: number | null
}) => [a?.next_due_date, a?.days_until_due]

describe('due dates on the net worth accounts', () => {
  it('works them out for open cards that owe a balance', async () => {
    const m = await byId()
    expect(due(m.get(A.due20))).toEqual(['2031-04-20', 10])
    expect(due(m.get(A.due10))).toEqual(['2031-04-10', 0]) // due today
    expect(due(m.get(A.due31))).toEqual(['2031-04-30', 20]) // clamped
  })

  it('is null when no due day is set (and the row is still there)', async () => {
    const m = await byId()
    expect(m.get(A.unset)).toMatchObject({ owed: '20.00' })
    expect(due(m.get(A.unset))).toEqual([null, null])
  })

  it('is null for zero-balance and overpaid cards', async () => {
    const m = await byId()
    expect(due(m.get(A.zero))).toEqual([null, null])
    expect(due(m.get(A.over))).toEqual([null, null])
  })

  it('is null for a closed card, a loan, and a non-card, even with a day stored', async () => {
    const m = await byId()
    expect(m.get(A.closed)?.owed).toBe('70.00')
    expect(due(m.get(A.closed))).toEqual([null, null])
    expect(due(m.get(A.loan))).toEqual([null, null])
    expect(due(m.get(A.checking))).toEqual([null, null])
  })

  it('is null for every account on a past ?date=, even for open cards', async () => {
    const m = await byId('2031-04-10', '2031-04-12')
    for (const a of m.values()) expect(due(a)).toEqual([null, null])
  })

  it('follows the injected today, not the real clock', async () => {
    const m = await byId('2031-04-10', '2031-04-10')
    expect(due(m.get(A.due20))?.[1]).toBe(10)
    // "Today" later in the month, the view date unchanged: not today's view.
    expect(due((await byId('2031-04-10', '2031-04-21')).get(A.due20))).toEqual([
      null,
      null,
    ])
  })

  it('never returns the stored due day or the active flag', async () => {
    const nw = await getNetWorth(ctx.db, { date: TODAY, today: TODAY })
    for (const a of nw.accounts) {
      expect(a).not.toHaveProperty('payment_due_day')
      expect(a).not.toHaveProperty('is_active')
    }
  })
})

describe('owed on credit and loan rows', () => {
  it('is exact cents, negative for an overpaid card, null for other types', async () => {
    const m = await byId()
    expect(m.get(A.due20)?.owed).toBe('100.00')
    expect(m.get(A.zero)?.owed).toBe('0.00')
    expect(m.get(A.over)?.owed).toBe('-5.00')
    expect(m.get(A.loan)?.owed).toBe('900.00')
    expect(m.get(A.checking)?.owed).toBeNull()
  })

  it('the card rows add up to credit_card_owed, in cents', async () => {
    const nw = await getNetWorth(ctx.db, { date: TODAY, today: TODAY })
    const cents = (v: string) => BigInt(v.replace('.', ''))
    const cards = nw.accounts.filter((a) => a.type === 'credit')
    const sum = cards.reduce((s, a) => s + cents(a.owed ?? '0.00'), 0n)
    expect(sum).toBe(cents(nw.credit_card_owed))
  })
})

describe('GET /api/net-worth with an injected clock', () => {
  const app = (now: Date, timeZone = 'America/New_York') =>
    createApp({ db: ctx.db, apiToken: undefined, timeZone, now: () => now })

  it('uses the app time zone for "today"', async () => {
    // 2031-04-10 03:00 UTC is still April 9 in New York.
    const instant = new Date('2031-04-10T03:00:00Z')
    const ny = await request(app(instant)).get('/api/net-worth?date=2031-04-10')
    // The requested date is not New York's today, so no due dates.
    expect(
      ny.body.accounts.every(
        (a: { next_due_date: unknown }) => a.next_due_date === null,
      ),
    ).toBe(true)
    const utc = await request(app(instant, 'UTC')).get('/api/net-worth')
    const row = utc.body.accounts.find((a: { id: string }) => a.id === A.due10)
    expect(row).toMatchObject({
      next_due_date: '2031-04-10',
      days_until_due: 0,
    })
    expect(row).not.toHaveProperty('payment_due_day')
  })
})

describe('the database check and the sync', () => {
  it('refuses a due day of 0 or 32, accepts 1 and 31 and null', async () => {
    const set = (v: number | null) =>
      ctx.db
        .update(accounts)
        .set({ paymentDueDay: v })
        .where(eq(accounts.id, A.unset))
    await expect(set(0)).rejects.toThrow()
    await expect(set(32)).rejects.toThrow()
    await expect(set(1)).resolves.toBeDefined()
    await expect(set(31)).resolves.toBeDefined()
    await expect(set(null)).resolves.toBeDefined()
  })

  it('the Plaid sync never writes or clears it', async () => {
    const PLAID_ID = 'plaid-fake-due-day'
    const sync = (name: string) =>
      upsertPlaidAccount(ctx.db, INST, {
        account_id: PLAID_ID,
        name,
        mask: '1111',
        type: 'credit',
        subtype: 'credit card',
      })
    await sync('CREDIT CARD')
    await ctx.db
      .update(accounts)
      .set({ paymentDueDay: 17 })
      .where(eq(accounts.plaidAccountId, PLAID_ID))
    await sync('CREDIT CARD RENAMED') // changes the row, so the update path runs
    const [row] = await ctx.db
      .select({ day: accounts.paymentDueDay, name: accounts.name })
      .from(accounts)
      .where(eq(accounts.plaidAccountId, PLAID_ID))
    expect(row).toEqual({ day: 17, name: 'CREDIT CARD RENAMED' })
  })
})

describe('GET /api/cash: cards in due-date order', () => {
  const get = () =>
    request(
      createApp({
        db: ctx.db,
        apiToken: undefined,
        timeZone: 'UTC',
        now: () => new Date('2031-04-10T12:00:00Z'),
      }),
    ).get('/api/cash')

  it('lists owing cards by due date, undated last, with the running remainder', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body.cash).toBe('10.00')
    expect(
      res.body.bills.map(
        (b: {
          id: string
          owed: string
          next_due_date: string | null
          days_until_due: number | null
          cash_after: string
        }) => [b.id, b.owed, b.next_due_date, b.days_until_due, b.cash_after],
      ),
    ).toEqual([
      [A.due10, '50.00', '2031-04-10', 0, '-40.00'],
      [A.due20, '100.00', '2031-04-20', 10, '-140.00'],
      [A.due31, '10.00', '2031-04-30', 20, '-150.00'],
      // No due date: the closed card and the one with no day set, by name.
      [A.closed, '70.00', null, null, '-220.00'],
      [A.unset, '20.00', null, null, '-240.00'],
    ])
  })

  it('leaves zero and overpaid cards and loans out of the owed total', async () => {
    const res = await get()
    expect(res.body.cards_owed_total).toBe('250.00')
    expect(res.body.cash_after_cards).toBe('-240.00')
    const ids = res.body.bills.map((b: { id: string }) => b.id)
    expect(ids).not.toContain(A.zero)
    expect(ids).not.toContain(A.over)
    expect(ids).not.toContain(A.loan)
  })

  it('rejects unknown query parameters', async () => {
    const res = await request(
      createApp({
        db: ctx.db,
        apiToken: undefined,
        timeZone: 'UTC',
        now: () => new Date('2031-04-10T12:00:00Z'),
      }),
    ).get('/api/cash?date=2031-04-01')
    expect(res.status).toBe(400)
  })

  it('never returns the stored due day or the active flag', async () => {
    const res = await get()
    for (const row of [...res.body.bills, ...res.body.accounts]) {
      expect(row).not.toHaveProperty('payment_due_day')
      expect(row).not.toHaveProperty('is_active')
    }
  })
})
