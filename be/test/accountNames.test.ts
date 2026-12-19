/**
 * Account nicknames: the owner-chosen name that the Plaid sync never touches.
 * Runs against a seeded throwaway database with fake data only. Nicknames here
 * are made-up examples; real ones live only in the owner's database.
 */
import { eq } from 'drizzle-orm'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { accounts } from '../src/db/schema.js'
import { listAccounts } from '../src/db/queries/accounts.js'
import { getHoldings } from '../src/db/queries/holdings.js'
import { getNetWorth } from '../src/db/queries/netWorth.js'
import { listTransactions } from '../src/db/queries/transactions.js'
import { FAKE, fakeId } from '../src/db/seed/fakeData.js'
import { createApp } from '../src/http/app.js'
import { upsertPlaidAccount } from '../src/plaid/accounts.js'
import { seedFakeDb } from './seedDb.js'
import type { createThrowawayDb } from './throwawayDb.js'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>
const NOW = new Date('2026-06-15T16:00:00Z')

beforeAll(async () => {
  ctx = await seedFakeDb()
})
afterAll(async () => {
  await ctx?.drop()
})
afterEach(async () => {
  await ctx.db.update(accounts).set({ nickname: null })
})

const setNickname = (id: string, nickname: string | null) =>
  ctx.db.update(accounts).set({ nickname }).where(eq(accounts.id, id))
const api = () =>
  request(
    createApp({
      db: ctx.db,
      timeZone: 'America/New_York',
      now: () => NOW,
    }),
  )
const nameOf = async (id: string) =>
  (await listAccounts(ctx.db, { includeInactive: true })).find(
    (a) => a.id === id,
  )

describe('display name', () => {
  it('is the bank name when there is no nickname', async () => {
    const card = await nameOf(FAKE.account.card)
    expect(card).toMatchObject({
      name: 'Initech Card',
      bank_name: 'Initech Card',
    })
  })

  it('is the nickname when set, with the original kept as bank_name', async () => {
    await setNickname(FAKE.account.card, 'Example Card')
    expect(await nameOf(FAKE.account.card)).toMatchObject({
      name: 'Example Card',
      bank_name: 'Initech Card',
    })
  })

  it('is trimmed, and clearing the nickname brings the bank name back', async () => {
    await setNickname(FAKE.account.card, ' \tExample Card \n')
    expect((await nameOf(FAKE.account.card))?.name).toBe('Example Card')
    await setNickname(FAKE.account.card, null)
    expect((await nameOf(FAKE.account.card))?.name).toBe('Initech Card')
  })

  it('sorts accounts by display name within an institution', async () => {
    const inInstitution = async () =>
      (await listAccounts(ctx.db, { includeInactive: true }))
        .filter((a) => a.institution === 'Acme Fake Bank')
        .map((a) => a.id)
    const before = await inInstitution()
    expect(before.length).toBeGreaterThan(2)
    await setNickname(FAKE.account.checking, 'Zzz Example')
    await setNickname(FAKE.account.savings, 'Aaa Example')
    const after = await inInstitution()
    expect(after[0]).toBe(FAKE.account.savings)
    expect(after.at(-1)).toBe(FAKE.account.checking)
  })
})

describe('every query that returns an account name uses the display name', () => {
  it('transactions (with institution and last4)', async () => {
    await setNickname(FAKE.account.card, 'Example Card')
    const { items } = await listTransactions(ctx.db, { limit: 200 })
    const fromCard = items.filter((t) => t.account_id === FAKE.account.card)
    expect(fromCard.length).toBeGreaterThan(0)
    for (const t of fromCard) {
      expect(t).toMatchObject({
        account_name: 'Example Card',
        account_institution: 'Initech Fake Credit',
        account_last4: '0003',
      })
    }
    const others = items.filter((t) => t.account_id !== FAKE.account.card)
    expect(others.some((t) => t.account_name === 'Example Card')).toBe(false)
  })

  it('net worth accounts', async () => {
    await setNickname(FAKE.account.card, 'Example Card')
    const nw = await getNetWorth(ctx.db, {
      date: '2026-06-15',
      today: '2026-06-15',
    })
    const card = nw.accounts.find((a) => a.id === FAKE.account.card)
    expect(card?.name).toBe('Example Card')
  })

  it('holdings', async () => {
    await setNickname(FAKE.account.brokerage, 'Example Brokerage')
    const holdings = await getHoldings(ctx.db)
    const brokerage = holdings.accounts.find(
      (a) => a.account_id === FAKE.account.brokerage,
    )
    expect(brokerage?.account_name).toBe('Example Brokerage')
    expect(brokerage?.institution).toBe('Globex Fake Brokerage')
  })
})

describe('over HTTP', () => {
  it('shows the nickname as name and the original as bank_name on /api/accounts', async () => {
    await setNickname(FAKE.account.card, 'Example Card')
    const res = await api().get('/api/accounts')
    const card = res.body.accounts.find(
      (a: { id: string }) => a.id === FAKE.account.card,
    )
    expect(card).toMatchObject({
      name: 'Example Card',
      bank_name: 'Initech Card',
      institution: 'Initech Fake Credit',
      last4: '0003',
    })
    expect(Object.keys(card).sort()).toEqual([
      'balance',
      'balance_as_of',
      'bank_name',
      'bucket',
      'id',
      'institution',
      'is_active',
      'last4',
      'name',
      'type',
    ])
  })

  it('never returns a raw nickname field anywhere', async () => {
    await setNickname(FAKE.account.card, 'Example Card')
    for (const path of [
      '/api/accounts',
      '/api/net-worth',
      '/api/holdings',
      '/api/transactions',
    ]) {
      const res = await api().get(path)
      expect(res.status).toBe(200)
      expect(res.text).not.toContain('"nickname"')
    }
  })

  it('uses the nickname on net worth, holdings, and transactions', async () => {
    await setNickname(FAKE.account.card, 'Example Card')
    await setNickname(FAKE.account.brokerage, 'Example Brokerage')
    const nw = await api().get('/api/net-worth')
    expect(
      nw.body.accounts.find((a: { id: string }) => a.id === FAKE.account.card)
        .name,
    ).toBe('Example Card')
    const h = await api().get('/api/holdings')
    expect(
      h.body.accounts.find(
        (a: { account_id: string }) => a.account_id === FAKE.account.brokerage,
      ).account_name,
    ).toBe('Example Brokerage')
    const t = await api().get('/api/transactions?limit=200')
    expect(
      t.body.items.find(
        (i: { account_id: string }) => i.account_id === FAKE.account.card,
      ),
    ).toMatchObject({
      account_name: 'Example Card',
      account_institution: 'Initech Fake Credit',
      account_last4: '0003',
    })
  })
})

describe('accounts_nickname_valid constraint', () => {
  const tryNickname = (value: string | null) =>
    ctx.pool.query('update accounts set nickname = $1 where id = $2', [
      value,
      FAKE.account.card,
    ])

  it('accepts null, normal text, and exactly 60 characters', async () => {
    await expect(tryNickname(null)).resolves.toBeDefined()
    await expect(tryNickname('Example Card')).resolves.toBeDefined()
    await expect(tryNickname('x'.repeat(60))).resolves.toBeDefined()
  })

  it('rejects blank and whitespace-only nicknames', async () => {
    for (const bad of ['', '   ', '\t', '\n', ' \t\r\n ']) {
      await expect(tryNickname(bad)).rejects.toMatchObject({
        code: '23514',
        constraint: 'accounts_nickname_valid',
      })
    }
  })

  it('rejects a nickname longer than 60 characters', async () => {
    await expect(tryNickname('x'.repeat(61))).rejects.toMatchObject({
      code: '23514',
      constraint: 'accounts_nickname_valid',
    })
  })
})

describe('the Plaid sync never writes or clears a nickname', () => {
  const PLAID_ID = 'fake-plaid-account-for-nickname'
  const institution = fakeId('inst', 1) // a Plaid institution in the seed
  const row = async () => {
    const [r] = await ctx.db
      .select()
      .from(accounts)
      .where(eq(accounts.plaidAccountId, PLAID_ID))
    return r
  }
  const sync = (over: Partial<Parameters<typeof upsertPlaidAccount>[2]> = {}) =>
    upsertPlaidAccount(ctx.db, institution, {
      account_id: PLAID_ID,
      name: 'CREDIT CARD',
      mask: '1111',
      type: 'credit',
      subtype: 'credit card',
      ...over,
    })

  afterEach(async () => {
    await ctx.db.delete(accounts).where(eq(accounts.plaidAccountId, PLAID_ID))
  })

  it('creates new accounts without a nickname', async () => {
    await sync()
    expect((await row())?.nickname).toBeNull()
  })

  it('keeps the nickname when the bank changes the name, type, and last4', async () => {
    await sync()
    const id = (await row())!.id
    await setNickname(id, 'Example Card')
    await sync({
      name: 'A NEW BANK NAME',
      mask: '2222',
      type: 'depository',
      subtype: 'checking',
    })
    expect(await row()).toMatchObject({
      nickname: 'Example Card',
      name: 'A NEW BANK NAME',
      last4: '2222',
    })
  })

  it('keeps the nickname on an unchanged re-run, and leaves the row alone', async () => {
    await sync()
    await setNickname((await row())!.id, 'Example Card')
    const before = await row()
    await sync()
    const after = await row()
    expect(after?.nickname).toBe('Example Card')
    expect(after?.updatedAt).toEqual(before?.updatedAt)
  })

  it('keeps the nickname when a closed account is reactivated', async () => {
    await sync()
    const id = (await row())!.id
    await ctx.db
      .update(accounts)
      .set({ nickname: 'Example Card', isActive: false })
      .where(eq(accounts.id, id))
    await sync()
    expect(await row()).toMatchObject({
      nickname: 'Example Card',
      isActive: true,
    })
  })

  it('does not invent a nickname for an account that has none', async () => {
    await sync()
    await sync({ name: 'RENAMED BY BANK' })
    expect(await row()).toMatchObject({
      nickname: null,
      name: 'RENAMED BY BANK',
    })
  })
})
