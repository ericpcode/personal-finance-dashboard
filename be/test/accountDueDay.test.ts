/**
 * The owner script that sets or clears a card's due day: argument checks,
 * the core against a throwaway database, and the real process for bad input.
 * Fake ids only. The real process is never given a database.
 */
import { spawnSync } from 'node:child_process'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { accounts, institutions } from '../src/db/schema.js'
import { fakeId } from '../src/db/seed/fakeData.js'
import {
  describeResult,
  parseDueDayArgs,
  setDueDay,
} from '../src/jobs/accountDueDay.js'
import { createThrowawayDb } from './throwawayDb.js'

const CARD = fakeId('acct', 1)
const CHECKING = fakeId('acct', 2)
const MISSING = fakeId('acct', 99)

describe('parseDueDayArgs', () => {
  it('accepts a uuid with 1-31 or clear', () => {
    expect(parseDueDayArgs([CARD, '1'])).toEqual({ accountId: CARD, day: 1 })
    expect(parseDueDayArgs([CARD, '31'])).toEqual({ accountId: CARD, day: 31 })
    expect(parseDueDayArgs([CARD, 'clear'])).toEqual({
      accountId: CARD,
      day: null,
    })
  })

  it.each([
    ['0'],
    ['32'],
    ['-1'],
    ['05'],
    ['1.5'],
    ['1e1'],
    [' 5'],
    ['5 '],
    [''],
    ['CLEAR'],
    ['null'],
    ['+5'],
    ['100'],
    ['٣'],
  ])('rejects the day %j', (day) => {
    expect(parseDueDayArgs([CARD, day])).toBeNull()
  })

  it('rejects a bad id and the wrong number of arguments', () => {
    expect(parseDueDayArgs(['acme-card', '5'])).toBeNull()
    expect(parseDueDayArgs([CARD.replace(/-/g, ''), '5'])).toBeNull()
    expect(parseDueDayArgs([`${CARD}x`, '5'])).toBeNull()
    expect(parseDueDayArgs([])).toBeNull()
    expect(parseDueDayArgs([CARD])).toBeNull()
    expect(parseDueDayArgs([CARD, '5', 'extra'])).toBeNull()
  })
})

describe('setDueDay', () => {
  let ctx: Awaited<ReturnType<typeof createThrowawayDb>>
  beforeAll(async () => {
    ctx = await createThrowawayDb('duedayscript')
    const inst = fakeId('inst', 1)
    await ctx.db
      .insert(institutions)
      .values({ id: inst, name: 'Acme', source: 'manual' })
    await ctx.db.insert(accounts).values([
      { id: CARD, institutionId: inst, name: 'Acme Card', type: 'credit' },
      {
        id: CHECKING,
        institutionId: inst,
        name: 'Acme Checking',
        type: 'checking',
      },
    ])
  })
  afterAll(async () => {
    await ctx?.drop()
  })
  const day = async (id: string) =>
    (
      await ctx.db
        .select({ d: accounts.paymentDueDay })
        .from(accounts)
        .where(eq(accounts.id, id))
    )[0]?.d

  it('sets, changes and clears the day on a credit card', async () => {
    expect(await setDueDay(ctx.db, { accountId: CARD, day: 12 })).toBe('set')
    expect(await day(CARD)).toBe(12)
    expect(await setDueDay(ctx.db, { accountId: CARD, day: 31 })).toBe('set')
    expect(await day(CARD)).toBe(31)
    expect(await setDueDay(ctx.db, { accountId: CARD, day: null })).toBe(
      'cleared',
    )
    expect(await day(CARD)).toBeNull()
  })

  it('refuses an unknown account and a non-card, changing nothing', async () => {
    expect(await setDueDay(ctx.db, { accountId: MISSING, day: 5 })).toBe(
      'no_such_account',
    )
    expect(await setDueDay(ctx.db, { accountId: CHECKING, day: 5 })).toBe(
      'not_a_credit_card',
    )
    expect(await day(CHECKING)).toBeNull()
  })

  it('every message is fixed text with no id and no day in it', () => {
    for (const r of [
      'set',
      'cleared',
      'no_such_account',
      'not_a_credit_card',
    ] as const) {
      const line = describeResult(r)
      expect(line).not.toMatch(/[0-9]{2}|[0-9a-f]{8}-/)
    }
  })
})

describe('the real process', () => {
  // Bad arguments are rejected before the environment or a database is read,
  // so these runs have no DATABASE_URL and cannot connect to anything.
  const run = (args: string[]) =>
    spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/accountDueDay.ts', ...args],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH ?? '',
          SystemRoot: process.env.SystemRoot ?? '',
        },
      },
    )

  it.each([
    [[]],
    [['not-a-uuid', '5']],
    [[CARD, '32']],
    [[CARD, '0']],
    [[CARD]],
  ])('exits 1 with the usage line for %j', (args) => {
    const r = run(args as string[])
    expect(r.status).toBe(1)
    expect(r.stderr.trim()).toBe(
      'Usage: account:due-day <account-uuid> <1-31|clear>',
    )
    expect(r.stdout).toBe('')
  })

  it('with good arguments but no database setting, names only the variable', () => {
    const r = run([CARD, '5'])
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/DATABASE_URL|Invalid environment variables/)
    expect(r.stderr + r.stdout).not.toContain(CARD)
  })
})
