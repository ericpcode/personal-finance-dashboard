/**
 * The category backfill (import:csv --backfill-categories), against a
 * throwaway local Postgres. Every merchant, amount, date and card number below
 * is fake.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { and, count, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  accounts,
  categories,
  categoryRules,
  institutions,
  transactions,
} from '../src/db/schema.js'
import { fakeId } from '../src/db/seed/fakeData.js'
import { capitalOneCard } from '../src/imports/capitalOneCard.js'
import { runClassification } from '../src/jobs/classify.js'
import {
  formatBackfillSummary,
  ImportRefusal,
  MESSAGES,
  runCategoryBackfill,
  runCsvImport,
} from '../src/jobs/importCsv.js'
import { testDatabaseUrl } from './testDb.js'
import { createThrowawayDb } from './throwawayDb.js'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>

const INST = fakeId('inst', 1)
const BANK = fakeId('acct', 2)
const LAST4 = '7788'
const CUTOFF = '2026-04-01'
const HEADER =
  'Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit'
const line = (
  posted: string,
  description: string,
  category: string,
  debit: string,
  credit = '',
  card = LAST4,
) => `${posted},${posted},${card},${description},${category},${debit},${credit}`
const csv = (...lines: string[]) => [HEADER, ...lines].join('\r\n') + '\r\n'

// Rows used by most tests: a mapped debit, a mapped debit, an unmapped credit,
// a Payment/Credit credit and an unknown-category debit.
const FILE = csv(
  line('2026-03-02', 'FAKE DINER', 'Dining', '12.00'),
  line('2026-03-03', 'FAKE AIRLINE', 'Airfare', '300.00'),
  line('2026-03-04', 'FAKE STORE REFUND', 'Payment/Credit', '', '9.00'),
  line('2026-03-05', 'FAKE PAYMENT', 'Payment/Credit', '', '100.00'),
  line('2026-03-06', 'FAKE ODDITY', 'Mystery', '4.00'),
)
const DINING = 'FOOD_AND_DRINK > FOOD_AND_DRINK_RESTAURANT'
const FLIGHT = 'TRAVEL > TRAVEL_FLIGHTS'

beforeAll(async () => {
  ctx = await createThrowawayDb('csvbackfill')
  await ctx.db
    .insert(institutions)
    .values({ id: INST, name: 'Acme Fake Bank', source: 'manual' })
  await ctx.db.insert(accounts).values({
    id: BANK,
    institutionId: INST,
    name: 'Acme Checking',
    type: 'checking',
    last4: '0001',
  })
})
afterAll(async () => {
  await ctx?.drop()
})

let next = 100
/** A fresh fake credit card, with the file imported the OLD way (no category). */
async function importedCard(
  text = FILE,
  { withCategory = false }: { withCategory?: boolean } = {},
) {
  const id = fakeId('acct', next++)
  await ctx.db.insert(accounts).values({
    id,
    institutionId: INST,
    name: `Acme Card ${next}`,
    type: 'credit',
    last4: LAST4,
  })
  await runCsvImport({
    db: ctx.db,
    format: capitalOneCard,
    text,
    accountId: id,
    apply: true,
    cutoff: CUTOFF,
  })
  if (!withCategory) {
    // What the first version of the importer stored.
    await ctx.db
      .update(transactions)
      .set({ plaidCategory: null })
      .where(eq(transactions.accountId, id))
  }
  return id
}

const backfill = (
  accountId: string,
  over: { text?: string; apply?: boolean; cutoff?: string } = {},
) =>
  runCategoryBackfill({
    db: ctx.db,
    format: capitalOneCard,
    text: over.text ?? FILE,
    accountId,
    apply: over.apply ?? false,
    cutoff: over.cutoff ?? CUTOFF,
  })
const rowsOf = (accountId: string) =>
  ctx.db
    .select()
    .from(transactions)
    .where(eq(transactions.accountId, accountId))
    .orderBy(transactions.date)
const total = async () =>
  (await ctx.db.select({ n: count() }).from(transactions))[0]!.n

describe('backfill dry run', () => {
  it('counts and writes nothing', async () => {
    const id = await importedCard()
    const before = await rowsOf(id)
    const summary = await backfill(id)
    expect(summary).toEqual({
      rowsRead: 5,
      skippedCutoff: 0,
      matched: 5,
      updated: 2,
      noMapping: 3,
      alreadyCategorized: 0,
      notFound: 0,
      applied: false,
    })
    expect(await rowsOf(id)).toEqual(before)
  })

  it('prints counts only', async () => {
    const id = await importedCard()
    const lines = formatBackfillSummary(await backfill(id))
    expect(lines).toEqual([
      'Dry run, nothing written. Add --apply to write.',
      'Rows read: 5',
      'Skipped, on or after the cutoff: 0',
      'Matched to imported rows: 5',
      'To update: 2',
      'No mapping, left as they are: 3',
      'Already had a category, left as they are: 0',
      'Not found in the database: 0',
    ])
    const text = lines.join('\n')
    for (const secret of [
      'FAKE',
      'Dining',
      'Airfare',
      FLIGHT,
      LAST4,
      '300.00',
    ]) {
      expect(text).not.toContain(secret)
    }
  })
})

describe('backfill apply', () => {
  it('sets only plaid_category, on the mapped rows only', async () => {
    const id = await importedCard()
    const before = await rowsOf(id)
    const summary = await backfill(id, { apply: true })
    expect(summary).toMatchObject({ updated: 2, applied: true })

    const after = await rowsOf(id)
    expect(after).toHaveLength(before.length)
    for (const row of after) {
      const old = before.find((b) => b.id === row.id)!
      const { plaidCategory, updatedAt, ...rest } = row
      const {
        plaidCategory: oldCategory,
        updatedAt: oldUpdated,
        ...oldRest
      } = old
      // Every other column is exactly as it was. (updated_at is the last
      // modified time, which Drizzle moves on any update.)
      expect(rest).toEqual(oldRest)
      expect(updatedAt.getTime()).toBeGreaterThanOrEqual(oldUpdated.getTime())
      expect(oldCategory).toBeNull()
      const expected =
        row.description === 'FAKE DINER'
          ? DINING
          : row.description === 'FAKE AIRLINE'
            ? FLIGHT
            : null
      expect(plaidCategory, row.description).toBe(expected)
    }
  })

  it('is idempotent: a second run updates 0 and changes nothing', async () => {
    const id = await importedCard()
    await backfill(id, { apply: true })
    const snapshot = await rowsOf(id)
    const again = await backfill(id, { apply: true })
    expect(again).toMatchObject({
      updated: 0,
      alreadyCategorized: 2,
      noMapping: 3,
      matched: 5,
    })
    expect(await rowsOf(id)).toEqual(snapshot)
  })

  it('never inserts rows', async () => {
    const id = await importedCard(
      csv(line('2026-03-02', 'FAKE DINER', 'Dining', '12.00')),
    )
    const before = await total()
    const summary = await backfill(id, {
      apply: true,
      text: csv(
        line('2026-03-02', 'FAKE DINER', 'Dining', '12.00'),
        line('2026-03-09', 'FAKE NEVER IMPORTED', 'Dining', '5.00'),
      ),
    })
    expect(summary).toMatchObject({ rowsRead: 2, updated: 1, notFound: 1 })
    expect(await total()).toBe(before)
  })

  it('does not overwrite a category that is already set', async () => {
    const id = await importedCard()
    await ctx.db
      .update(transactions)
      .set({ plaidCategory: 'FOOD_AND_DRINK > FOOD_AND_DRINK_COFFEE' })
      .where(
        and(
          eq(transactions.accountId, id),
          eq(transactions.description, 'FAKE DINER'),
        ),
      )
    const summary = await backfill(id, { apply: true })
    expect(summary).toMatchObject({ updated: 1, alreadyCategorized: 1 })
    const diner = (await rowsOf(id)).find((r) => r.description === 'FAKE DINER')
    expect(diner?.plaidCategory).toBe('FOOD_AND_DRINK > FOOD_AND_DRINK_COFFEE')
  })

  it('only touches this account, and only CSV rows', async () => {
    const mine = await importedCard()
    const other = await importedCard()
    const plaidRow = {
      accountId: mine,
      date: '2026-05-01',
      amount: '-1.00',
      description: 'FAKE DINER',
      source: 'plaid' as const,
      externalId: 'fake-bf-1',
      flowType: 'expense' as const,
    }
    await ctx.db.insert(transactions).values(plaidRow)
    const otherBefore = await rowsOf(other)
    await backfill(mine, { apply: true })
    expect(await rowsOf(other)).toEqual(otherBefore)
    const plaid = (await rowsOf(mine)).find((r) => r.source === 'plaid')
    expect(plaid?.plaidCategory).toBeNull()
  })

  it('rows on or after the cutoff are a separate count, not "not found"', async () => {
    const id = await importedCard()
    const summary = await backfill(id, {
      cutoff: '2026-03-04',
      text: FILE,
    })
    // Dated 03-04, 03-05 and 03-06 are on or after the cutoff.
    expect(summary).toMatchObject({
      rowsRead: 5,
      skippedCutoff: 3,
      notFound: 0,
      matched: 2,
      updated: 2,
    })
  })

  it('a different category name for the same row changes nothing it matches', async () => {
    const id = await importedCard()
    // The key ignores the category, so the same row with another name still
    // matches and gets that name's mapping.
    const summary = await backfill(id, {
      apply: true,
      text: csv(
        line('2026-03-02', 'FAKE DINER', 'Airfare', '12.00'),
        line('2026-03-03', 'FAKE AIRLINE', 'Airfare', '300.00'),
        line('2026-03-04', 'FAKE STORE REFUND', 'Payment/Credit', '', '9.00'),
        line('2026-03-05', 'FAKE PAYMENT', 'Payment/Credit', '', '100.00'),
        line('2026-03-06', 'FAKE ODDITY', 'Mystery', '4.00'),
      ),
    })
    expect(summary).toMatchObject({ matched: 5, notFound: 0, updated: 2 })
  })
})

describe('identical rows and the dedupe key', () => {
  it('two identical purchases are both found, by occurrence', async () => {
    const text = csv(
      line('2026-03-02', 'FAKE VENDING', 'Dining', '1.25'),
      line('2026-03-02', 'FAKE VENDING', 'Dining', '1.25'),
    )
    const id = await importedCard(text)
    expect(await backfill(id, { text, apply: true })).toMatchObject({
      matched: 2,
      updated: 2,
      notFound: 0,
    })
  })

  it('the category does not change the key: re-importing a categorized file adds 0', async () => {
    const id = await importedCard(FILE, { withCategory: true })
    const again = await runCsvImport({
      db: ctx.db,
      format: capitalOneCard,
      text: FILE.replace('Dining', 'Airfare'),
      accountId: id,
      apply: true,
      cutoff: CUTOFF,
    })
    expect(again).toMatchObject({
      imported: 0,
      toImport: 0,
      alreadyImported: 5,
    })
  })

  it('a new import stores the mapped category', async () => {
    const id = await importedCard(FILE, { withCategory: true })
    const byName = new Map(
      (await rowsOf(id)).map((r) => [r.description, r.plaidCategory]),
    )
    expect(byName.get('FAKE DINER')).toBe(DINING)
    expect(byName.get('FAKE AIRLINE')).toBe(FLIGHT)
    expect(byName.get('FAKE STORE REFUND')).toBeNull()
    expect(byName.get('FAKE PAYMENT')).toBeNull()
    expect(byName.get('FAKE ODDITY')).toBeNull()
  })
})

describe('refusals match the import', () => {
  const refusal = async (promise: Promise<unknown>) => {
    try {
      await promise
    } catch (error) {
      expect(error).toBeInstanceOf(ImportRefusal)
      return error as ImportRefusal
    }
    throw new Error('expected a refusal')
  }

  it('a bad header, a bank account, a wrong card and invalid rows write nothing', async () => {
    const id = await importedCard()
    const before = await rowsOf(id)
    const outcomes = await Promise.all([
      refusal(
        backfill(id, { text: FILE.replace('Debit', 'Debits'), apply: true }),
      ),
      refusal(backfill(BANK, { apply: true })),
      refusal(
        backfill(id, {
          apply: true,
          text: csv(
            line('2026-03-02', 'FAKE DINER', 'Dining', '12.00', '', '9999'),
          ),
        }),
      ),
      refusal(
        backfill(id, {
          apply: true,
          text: csv(line('2026-02-30', 'FAKE DINER', 'Dining', '12.00')),
        }),
      ),
    ])
    expect(outcomes.map((e) => e.message)).toEqual([
      MESSAGES.badHeader,
      MESSAGES.notCard,
      MESSAGES.cardMismatch,
      MESSAGES.invalidRows,
    ])
    expect(await rowsOf(id)).toEqual(before)
  })

  it('with no Plaid rows, --cutoff is required', async () => {
    const id = await importedCard()
    const e = await refusal(
      runCategoryBackfill({
        db: ctx.db,
        format: capitalOneCard,
        text: FILE,
        accountId: id,
        apply: false,
      }),
    )
    expect(e.message).toBe(MESSAGES.needCutoff)
  })

  it('the cutoff comes from the earliest Plaid row, as in the import', async () => {
    const id = await importedCard()
    await ctx.db.insert(transactions).values({
      accountId: id,
      date: '2026-03-04',
      amount: '-1.00',
      description: 'FAKE PLAID ROW',
      source: 'plaid',
      externalId: `fake-bf-${id}`,
      flowType: 'expense',
    })
    const summary = await runCategoryBackfill({
      db: ctx.db,
      format: capitalOneCard,
      text: FILE,
      accountId: id,
      apply: false,
    })
    expect(summary).toMatchObject({ skippedCutoff: 3, matched: 2 })
  })
})

describe('after the backfill: classification', () => {
  it('fills categories from plaid_category and leaves flow types and pairs alone', async () => {
    const id = await importedCard()
    // A paired payment: a Plaid bank outflow matching the Payment/Credit row.
    await ctx.db.insert(transactions).values({
      accountId: BANK,
      date: '2026-03-05',
      amount: '-100.00',
      description: 'FAKE AUTOPAY',
      plaidCategory: 'LOAN_PAYMENTS > LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
      source: 'plaid',
      externalId: `fake-bf-pay-${id}`,
      flowType: 'expense',
    })
    const options = { db: ctx.db, dryRun: false, accountIds: [id, BANK] }
    await runClassification(options)
    const paired = await rowsOf(id)
    const flowOf = (rows: typeof paired) =>
      rows.map((r) => [r.description, r.flowType, r.transferPairId])
    expect(paired.find((r) => r.description === 'FAKE PAYMENT')?.flowType).toBe(
      'transfer',
    )
    expect(paired.every((r) => r.categoryId === null)).toBe(true)

    await backfill(id, { apply: true })
    const summary = await runClassification(options)
    expect(summary.categorizedFromPlaid).toBe(2)
    expect(summary.categoriesCreated).toBeGreaterThan(0)

    const after = await rowsOf(id)
    // Flow types and pair ids are exactly as before.
    expect(flowOf(after)).toEqual(flowOf(paired))
    const names = new Map(
      (await ctx.db.select().from(categories)).map((c) => [c.id, c.name]),
    )
    const byDescription = new Map(after.map((r) => [r.description, r]))
    const diner = byDescription.get('FAKE DINER')!
    expect(diner.categorySource).toBe('plaid')
    expect(names.get(diner.categoryId!)).toBe('FOOD_AND_DRINK_RESTAURANT')
    expect(byDescription.get('FAKE AIRLINE')?.categorySource).toBe('plaid')
    // Payment/Credit and unknown rows stay uncategorized.
    for (const d of ['FAKE STORE REFUND', 'FAKE PAYMENT', 'FAKE ODDITY']) {
      expect(byDescription.get(d)).toMatchObject({
        categoryId: null,
        categorySource: null,
      })
    }
    // A second classify changes nothing.
    expect((await runClassification(options)).updated).toBe(0)
  })

  it('a manual category and a rule category are not clobbered', async () => {
    const id = await importedCard()
    const [cat] = await ctx.db
      .insert(categories)
      .values([
        { name: 'FAKE MANUAL CATEGORY' },
        { name: 'FAKE RULE CATEGORY' },
      ])
      .returning()
    const [manualCat, ruleCat] = [
      cat!,
      (
        await ctx.db
          .select()
          .from(categories)
          .where(eq(categories.name, 'FAKE RULE CATEGORY'))
      )[0]!,
    ]
    await ctx.db
      .update(transactions)
      .set({ categoryId: manualCat.id, categorySource: 'manual' })
      .where(
        and(
          eq(transactions.accountId, id),
          eq(transactions.description, 'FAKE DINER'),
        ),
      )
    await ctx.db.insert(categoryRules).values({
      priority: 1,
      matchField: 'description',
      matchType: 'contains',
      pattern: 'FAKE AIRLINE',
      categoryId: ruleCat.id,
      isActive: true,
    })
    await backfill(id, { apply: true })
    await runClassification({ db: ctx.db, dryRun: false, accountIds: [id] })
    const rows = new Map((await rowsOf(id)).map((r) => [r.description, r]))
    expect(rows.get('FAKE DINER')).toMatchObject({
      categoryId: manualCat.id,
      categorySource: 'manual',
      plaidCategory: DINING, // the Plaid category is still filled
    })
    expect(rows.get('FAKE AIRLINE')).toMatchObject({
      categoryId: ruleCat.id,
      categorySource: 'rule',
      plaidCategory: FLIGHT,
    })
  })
})

describe('the real process', () => {
  let dir: string
  let url: string
  let id: string
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pfd-backfill-'))
    const u = new URL(testDatabaseUrl())
    u.pathname = `/${ctx.name}`
    url = u.toString()
    id = await importedCard()
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const exec = (args: string[]) =>
    spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/importCsv.ts', ...args],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH ?? '',
          SystemRoot: process.env.SystemRoot ?? '',
          DATABASE_URL: url,
        },
      },
    )

  it('dry run, apply, apply again: counts only', () => {
    const path = join(dir, 'fake.csv')
    writeFileSync(path, FILE)
    const base = [path, id, '--backfill-categories', '--cutoff', CUTOFF]
    const dry = exec(base)
    expect(dry.status).toBe(0)
    expect(dry.stdout).toContain('Dry run, nothing written')
    expect(dry.stdout).toContain('To update: 2')
    const applied = exec([...base, '--apply'])
    expect(applied.status).toBe(0)
    expect(applied.stdout).toContain('Applied.')
    expect(applied.stdout).toContain('Updated: 2')
    const again = exec([...base, '--apply'])
    expect(again.stdout).toContain('Updated: 0')
    for (const out of [dry, applied, again]) {
      for (const secret of [
        'FAKE',
        'Dining',
        'Airfare',
        'TRAVEL',
        LAST4,
        'pfd-backfill',
      ]) {
        expect(out.stdout + out.stderr).not.toContain(secret)
      }
    }
  })

  it('refuses a bad header with the fixed message', () => {
    const path = join(dir, 'bad.csv')
    writeFileSync(path, FILE.replace('Credit', 'Credits'))
    const r = exec([path, id, '--backfill-categories', '--cutoff', CUTOFF])
    expect(r.status).toBe(1)
    expect(r.stderr.trim()).toBe(MESSAGES.badHeader)
  })
})
