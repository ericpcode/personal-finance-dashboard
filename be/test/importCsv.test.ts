/**
 * The CSV backfill, against a throwaway local Postgres. Every merchant,
 * amount, date and card number below is fake. The real-process tests write a
 * fake CSV to a temporary folder.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { and, count, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  accounts,
  importBatches,
  institutions,
  transactions,
} from '../src/db/schema.js'
import { fakeId } from '../src/db/seed/fakeData.js'
import { capitalOneCard } from '../src/imports/capitalOneCard.js'
import { runClassification } from '../src/jobs/classify.js'
import {
  formatImportSummary,
  formatInvalid,
  ImportRefusal,
  MESSAGES,
  runCsvImport,
} from '../src/jobs/importCsv.js'
import { testDatabaseUrl } from './testDb.js'
import { createThrowawayDb } from './throwawayDb.js'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>

const INST = fakeId('inst', 1)
const CARD = fakeId('acct', 1) // credit, last4 7788, Plaid rows from 2026-04-10
const BANK = fakeId('acct', 2) // checking
const NEW_CARD = fakeId('acct', 3) // credit, no Plaid rows, last4 7788
const OTHER_CARD = fakeId('acct', 4) // credit, last4 1111
const NO_LAST4 = fakeId('acct', 5) // credit, no last4
const MISSING = fakeId('acct', 99)
const LAST4 = '7788'

const HEADER =
  'Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit'
const line = (
  posted: string,
  description: string,
  debit: string,
  credit = '',
  card = LAST4,
  category = 'Merchandise',
) => `${posted},${posted},${card},${description},${category},${debit},${credit}`
const csv = (...lines: string[]) => [HEADER, ...lines].join('\r\n') + '\r\n'

beforeAll(async () => {
  ctx = await createThrowawayDb('csvimport')
  await ctx.db
    .insert(institutions)
    .values({ id: INST, name: 'Acme Fake Bank', source: 'manual' })
  const acct = (
    id: string,
    name: string,
    type: 'credit' | 'checking',
    last4: string | null,
  ) => ({ id, institutionId: INST, name, type, last4 })
  await ctx.db
    .insert(accounts)
    .values([
      acct(CARD, 'Acme Card', 'credit', LAST4),
      acct(BANK, 'Acme Checking', 'checking', '0001'),
      acct(NEW_CARD, 'Acme New Card', 'credit', LAST4),
      acct(OTHER_CARD, 'Acme Other Card', 'credit', '1111'),
      acct(NO_LAST4, 'Acme No Digits', 'credit', null),
    ])
  // The card's Plaid history starts on 2026-04-10.
  await ctx.db.insert(transactions).values([
    {
      accountId: CARD,
      date: '2026-04-10',
      amount: '-5.00',
      description: 'FAKE PLAID SHOP',
      source: 'plaid',
      externalId: 'fake-ext-1',
      flowType: 'expense',
    },
    {
      accountId: CARD,
      date: '2026-05-01',
      amount: '-6.00',
      description: 'FAKE PLAID SHOP TWO',
      source: 'plaid',
      externalId: 'fake-ext-2',
      flowType: 'expense',
    },
  ])
})
afterAll(async () => {
  await ctx?.drop()
})

const run = (
  text: string,
  over: { accountId?: string; apply?: boolean; cutoff?: string } = {},
) =>
  runCsvImport({
    db: ctx.db,
    format: capitalOneCard,
    text,
    accountId: over.accountId ?? CARD,
    apply: over.apply ?? false,
    cutoff: over.cutoff,
  })
const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(ImportRefusal)
    return error as ImportRefusal
  }
  throw new Error('expected a refusal')
}
const csvRows = (accountId = CARD) =>
  ctx.db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        eq(transactions.source, 'csv'),
      ),
    )
const total = async () =>
  (await ctx.db.select({ n: count() }).from(transactions))[0]!.n
const batches = async () =>
  (await ctx.db.select({ n: count() }).from(importBatches))[0]!.n
const newCard = async (n: number, name: string) => {
  const id = fakeId('acct', n)
  await ctx.db.insert(accounts).values({
    id,
    institutionId: INST,
    name,
    type: 'credit',
    last4: LAST4,
  })
  return id
}

describe('dry run', () => {
  const file = csv(
    line('2026-03-02', 'FAKE COFFEE', '4.50'),
    line('2026-03-15', 'FAKE REFUND', '', '9.00'),
    line('2026-02-20', 'FAKE BOOKS', '30.00'),
  )

  it('counts and writes nothing', async () => {
    const before = await total()
    const summary = await run(file)
    expect(summary).toMatchObject({
      rowsRead: 3,
      skippedCutoff: 0,
      alreadyImported: 0,
      toImport: 3,
      imported: 0,
      applied: false,
      cutoff: '2026-04-10',
    })
    expect(summary.perMonth).toEqual([
      ['2026-02', 1],
      ['2026-03', 2],
    ])
    expect(await total()).toBe(before)
    expect(await batches()).toBe(0)
  })

  it('prints the cutoff and the per-month counts, and nothing from the file', async () => {
    const lines = formatImportSummary(await run(file))
    expect(lines).toEqual([
      'Dry run, nothing written. Add --apply to import.',
      'Rows read: 3',
      'Skipped, on or after the cutoff: 0',
      'Already imported: 0',
      'To import: 3',
      'Cutoff: rows before 2026-04-10',
      '  2026-02: 1',
      '  2026-03: 2',
    ])
    const text = lines.join('\n')
    for (const secret of [
      'FAKE',
      '4.50',
      '9.00',
      '30.00',
      LAST4,
      '2026-03-02',
      '2026-02-20',
    ]) {
      expect(text).not.toContain(secret)
    }
  })
})

describe('apply', () => {
  it('imports the rows: signs, source, fields, batch', async () => {
    const file = csv(
      line('2026-03-02', '"FAKE COFFEE, LARGE"', '4.50'), // a comma in the text
      line('2026-03-15', 'FAKE REFUND', '', '9.00'),
      line('2026-03-20', 'FAKE PAYMENT RECEIVED', '', '100.00'),
      line('2026-03-21', 'FAKE ZELLE FROM SOMEONE', '', '20.00'),
    )
    const before = await total()
    const summary = await run(file, { apply: true })
    expect(summary).toMatchObject({ toImport: 4, imported: 4, applied: true })
    expect(await total()).toBe(before + 4)

    const rows = await csvRows()
    expect(rows).toHaveLength(4)
    const by = (d: string) => rows.find((r) => r.description.startsWith(d))!
    expect(by('FAKE COFFEE, LARGE')).toMatchObject({
      amount: '-4.50',
      date: '2026-03-02',
    })
    expect(by('FAKE REFUND').amount).toBe('9.00')
    for (const r of rows) {
      expect(r).toMatchObject({
        source: 'csv',
        pending: false,
        merchant: null,
        plaidCategory:
          'GENERAL_MERCHANDISE > GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE',
        categoryId: null,
        categorySource: null,
        externalId: null,
        transferPairId: null,
      })
      expect(r.dedupeKey).toMatch(/^csv:v1:[0-9a-f]{64}$/)
      expect(r.importBatchId).not.toBeNull()
      // Money in on a card is a refund-style expense until classified.
      expect(r.flowType).toBe('expense')
    }
    const [batch] = await ctx.db.select().from(importBatches)
    expect(batch).toMatchObject({
      sourceName: 'capitalone-card',
      rowCount: 4,
      status: 'complete',
    })
    expect(new Set(rows.map((r) => r.importBatchId))).toEqual(
      new Set([batch!.id]),
    )
  })

  it('applying the same file again imports 0 and makes no new batch', async () => {
    const file = csv(
      line('2026-03-02', 'FAKE COFFEE ONE', '4.50'),
      line('2026-03-15', 'FAKE REFUND ONE', '', '9.00'),
    )
    expect(await run(file, { apply: true })).toMatchObject({ imported: 2 })
    const before = await total()
    const batchesBefore = await batches()
    const again = await run(file, { apply: true })
    expect(again).toMatchObject({ imported: 0, toImport: 0 })
    expect(await total()).toBe(before)
    expect(await batches()).toBe(batchesBefore)
    expect(formatImportSummary(again)).toContain('Imported: 0')
  })

  it('rows that look the same stay separate rows, and a re-run adds none', async () => {
    const acct = await newCard(60, 'Acme Twin Card')
    const file = csv(
      line('2026-03-02', 'FAKE VENDING', '1.25'),
      line('2026-03-02', 'FAKE VENDING', '1.25'),
      line('2026-03-02', 'fake  vending', '1.25'),
    )
    const opts = { accountId: acct, apply: true, cutoff: '2026-04-01' }
    expect(await run(file, opts)).toMatchObject({ imported: 3 })
    expect(await csvRows(acct)).toHaveLength(3)
    expect(await run(file, opts)).toMatchObject({ imported: 0 })
  })

  it('a corrected file can fill a gap: only the new row is added', async () => {
    const acct = await newCard(61, 'Acme Gap Card')
    const opts = { accountId: acct, apply: true, cutoff: '2026-04-01' }
    await run(
      csv(
        line('2026-03-10', 'FAKE ONE', '1.00'),
        line('2026-03-20', 'FAKE TWO', '2.00'),
      ),
      opts,
    )
    const summary = await run(
      csv(
        line('2026-03-05', 'FAKE EARLIER', '3.00'),
        line('2026-03-10', 'FAKE ONE', '1.00'),
        line('2026-03-20', 'FAKE TWO', '2.00'),
      ),
      opts,
    )
    expect(summary).toMatchObject({
      rowsRead: 3,
      alreadyImported: 2,
      imported: 1,
    })
    expect(await csvRows(acct)).toHaveLength(3)
  })

  it('is all or nothing: a failure at the end rolls back every row and the batch', async () => {
    const acct = await newCard(62, 'Acme Rollback Card')
    const failing = Object.create(ctx.db, {
      transaction: {
        value: (fn: (tx: unknown) => Promise<unknown>) =>
          ctx.db.transaction(async (tx) => {
            await fn(tx)
            throw new Error('boom')
          }),
      },
    })
    const batchesBefore = await batches()
    await expect(
      runCsvImport({
        db: failing,
        format: capitalOneCard,
        text: csv(
          line('2026-03-10', 'FAKE ONE', '1.00'),
          line('2026-03-11', 'FAKE TWO', '2.00'),
        ),
        accountId: acct,
        apply: true,
        cutoff: '2026-04-01',
      }),
    ).rejects.toThrow('boom')
    expect(await csvRows(acct)).toHaveLength(0)
    expect(await batches()).toBe(batchesBefore)
  })

  it('the database itself refuses a second row with the same key', async () => {
    const [row] = await csvRows()
    await expect(
      ctx.db.insert(transactions).values({
        accountId: CARD,
        date: '2026-03-30',
        amount: '-1.00',
        description: 'FAKE DUPLICATE KEY',
        source: 'csv',
        dedupeKey: row!.dedupeKey,
        flowType: 'expense',
      }),
    ).rejects.toThrow()
  })

  it('the unique index ignores Plaid rows, which have no key', async () => {
    const plaid = (n: number) => ({
      accountId: BANK,
      date: '2026-01-01',
      amount: '-1.00',
      description: `FAKE PLAID ${n}`,
      source: 'plaid' as const,
      externalId: `fake-ext-x${n}`,
      flowType: 'expense' as const,
    })
    await expect(
      ctx.db.insert(transactions).values([plaid(1), plaid(2)]),
    ).resolves.toBeDefined()
  })
})

describe('cutoff', () => {
  const acct = fakeId('acct', 70)
  beforeAll(async () => {
    await ctx.db.insert(accounts).values({
      id: acct,
      institutionId: INST,
      name: 'Acme Cutoff Card',
      type: 'credit',
      last4: LAST4,
    })
    await ctx.db.insert(transactions).values({
      accountId: acct,
      date: '2026-04-10',
      amount: '-1.00',
      description: 'FAKE PLAID FIRST',
      source: 'plaid',
      externalId: 'fake-ext-c1',
      flowType: 'expense',
    })
  })
  const file = csv(
    line('2026-04-09', 'FAKE DAY BEFORE', '1.00'),
    line('2026-04-10', 'FAKE SAME DAY', '2.00'),
    line('2026-04-11', 'FAKE DAY AFTER', '3.00'),
  )

  it('imports only rows strictly before the earliest Plaid row', async () => {
    const summary = await run(file, { accountId: acct })
    expect(summary).toMatchObject({
      rowsRead: 3,
      skippedCutoff: 2,
      toImport: 1,
      cutoff: '2026-04-10',
    })
    expect(summary.perMonth).toEqual([['2026-04', 1]])
  })

  it('--cutoff can lower it, never raise it', async () => {
    expect(
      await run(file, { accountId: acct, cutoff: '2026-04-09' }),
    ).toMatchObject({ toImport: 0, skippedCutoff: 3, cutoff: '2026-04-09' })
    expect(
      await run(file, { accountId: acct, cutoff: '2026-05-01' }),
    ).toMatchObject({ toImport: 1, cutoff: '2026-04-10' })
  })

  it('imported CSV rows do not move the cutoff', async () => {
    await run(file, { accountId: acct, apply: true })
    const again = await run(file, { accountId: acct })
    expect(again.cutoff).toBe('2026-04-10')
    expect(again).toMatchObject({ toImport: 0, alreadyImported: 1 })
  })

  it('with no Plaid rows, --cutoff is required', async () => {
    const e = await refusal(run(file, { accountId: NEW_CARD }))
    expect(e.message).toBe(MESSAGES.needCutoff)
    expect(
      await run(file, { accountId: NEW_CARD, cutoff: '2026-04-10' }),
    ).toMatchObject({ toImport: 1, cutoff: '2026-04-10' })
  })

  it('an empty file (header only) imports nothing', async () => {
    expect(await run(csv(), { accountId: acct, apply: true })).toMatchObject({
      rowsRead: 0,
      imported: 0,
    })
  })
})

describe('refusals, each with a fixed message and nothing written', () => {
  const good = csv(line('2026-03-02', 'FAKE COFFEE', '4.50'))
  const check = async (promise: Promise<unknown>, message: string) => {
    const outcome = refusal(promise) // observe the rejection straight away
    const before = await total()
    const e = await outcome
    expect(e.message).toBe(message)
    expect(await total()).toBe(before)
    return e
  }

  it('a bad header', async () => {
    await check(run(good.replace('Debit', 'Debits')), MESSAGES.badHeader)
    await check(run(good.replace('Card No.', 'Card')), MESSAGES.badHeader)
    await check(run(''), MESSAGES.badHeader)
    await check(run('a,b\r\n1,2\r\n'), MESSAGES.badHeader)
  })

  it('a file that is not CSV', async () => {
    await check(run(`${HEADER}\r\n"unclosed,1\r\n`), MESSAGES.notCsv)
  })

  it('an account that is missing, not a credit card, or has no last four', async () => {
    await check(
      run(good, { accountId: MISSING, apply: true }),
      MESSAGES.noAccount,
    )
    await check(run(good, { accountId: BANK, apply: true }), MESSAGES.notCard)
    await check(
      run(good, { accountId: NO_LAST4, apply: true, cutoff: '2026-04-01' }),
      MESSAGES.noLast4,
    )
  })

  it('a card number that does not match the account, without printing either', async () => {
    const e = await check(
      run(csv(line('2026-03-02', 'FAKE COFFEE', '4.50', '', '9999')), {
        apply: true,
      }),
      MESSAGES.cardMismatch,
    )
    expect(e.message).not.toMatch(/9999|7788/)
    await check(
      run(good, { accountId: OTHER_CARD, apply: true, cutoff: '2026-04-01' }),
      MESSAGES.cardMismatch,
    )
  })

  it('more than one card number in the file', async () => {
    const e = await check(
      run(
        csv(
          line('2026-03-02', 'FAKE A', '1.00'),
          line('2026-03-03', 'FAKE B', '2.00', '', '1111'),
        ),
        { apply: true },
      ),
      MESSAGES.severalCards,
    )
    expect(e.message).not.toMatch(/1111|7788/)
  })

  it('any invalid row aborts the whole run, with counts only', async () => {
    const file = csv(
      line('2026-03-02', 'FAKE OK ONE', '4.50'),
      line('2026-02-30', 'FAKE BAD DATE', '1.00'),
      line('2026-03-04', 'FAKE BOTH', '1.00', '2.00'),
      line('2026-03-05', 'FAKE NEITHER', '', ''),
      line('2026-03-06', 'FAKE BAD AMOUNT', '$1.00'),
      line('2026-03-07', 'FAKE OK TWO', '2.00'),
    )
    const e = await check(run(file, { apply: true }), MESSAGES.invalidRows)
    expect(e.invalid).toEqual({
      columns: 0,
      date: 1,
      amount: 3,
      description: 0,
      card: 0,
    })
    const text = `${e.message}\n${formatInvalid(e.invalid!)}`
    expect(text).toContain(
      'Invalid rows: 4 (wrong column count 0, date 1, amount 3, description 0, card 0)',
    )
    expect(text).not.toMatch(/FAKE|\$1|2026-/)
  })

  it('an invalid row dated after the cutoff still aborts', async () => {
    const file = csv(
      line('2026-03-02', 'FAKE OK', '4.50'),
      line('2026-09-31', 'FAKE LATE BAD', '1.00'),
    )
    await check(run(file), MESSAGES.invalidRows)
  })

  it('a row with the wrong number of columns is counted', async () => {
    const e = await refusal(
      run(`${HEADER}\r\n2026-03-02,2026-03-02,${LAST4},FAKE SHORT\r\n`),
    )
    expect(e.invalid?.columns).toBe(1)
  })
})

describe('file shapes and amounts', () => {
  it('reads a BOM, LF line ends, blank lines and MM/DD/YYYY dates', async () => {
    const id = await newCard(81, 'Acme Shape Card 1')
    const text =
      '﻿' +
      [
        HEADER,
        '',
        '03/02/2026,03/02/2026,7788,FAKE ONE,Dining,4.50,',
        '',
        '2026-03-03,2026-03-03,7788,"FAKE, TWO ""QUOTED""",Dining,,2.00',
        '',
      ].join('\n')
    const summary = await run(text, {
      accountId: id,
      apply: true,
      cutoff: '2026-04-01',
    })
    expect(summary).toMatchObject({ rowsRead: 2, imported: 2 })
    const rows = await csvRows(id)
    expect(rows.map((r) => [r.date, r.amount]).sort()).toEqual([
      ['2026-03-02', '-4.50'],
      ['2026-03-03', '2.00'],
    ])
    expect(rows.find((r) => r.amount === '2.00')?.description).toBe(
      'FAKE, TWO "QUOTED"',
    )
  })

  it('stores large cent amounts exactly, and a zero as 0.00', async () => {
    const id = await newCard(82, 'Acme Shape Card 2')
    await run(
      csv(
        line('2026-03-02', 'FAKE BIG DEBIT', '999999999999.99'),
        line('2026-03-03', 'FAKE BIG CREDIT', '', '123456789012.34'),
        line('2026-03-04', 'FAKE ZERO', '0.00'),
        line('2026-03-05', 'FAKE TENTHS', '0.10'),
      ),
      { accountId: id, apply: true, cutoff: '2026-04-01' },
    )
    const amounts = Object.fromEntries(
      (await csvRows(id)).map((r) => [r.description, r.amount]),
    )
    expect(amounts).toEqual({
      'FAKE BIG DEBIT': '-999999999999.99',
      'FAKE BIG CREDIT': '123456789012.34',
      'FAKE ZERO': '0.00',
      'FAKE TENTHS': '-0.10',
    })
  })

  it('refuses an amount larger than the column holds', async () => {
    const id = await newCard(83, 'Acme Shape Card 3')
    const e = await refusal(
      run(csv(line('2026-03-02', 'FAKE HUGE', '1000000000000.00')), {
        accountId: id,
        cutoff: '2026-04-01',
      }),
    )
    expect(e.invalid?.amount).toBe(1)
  })

  it('stores the mapped category, never the bank name', async () => {
    const id = await newCard(84, 'Acme Shape Card 4')
    await run(csv(line('2026-03-02', 'FAKE COFFEE', '4.50')), {
      accountId: id,
      apply: true,
      cutoff: '2026-04-01',
    })
    const [row] = await csvRows(id)
    expect(JSON.stringify(row)).not.toContain('Merchandise')
    expect(row?.plaidCategory).toMatch(/^GENERAL_MERCHANDISE > /)
  })
})

describe('after the import: classification', () => {
  const card = fakeId('acct', 90)
  beforeAll(async () => {
    await ctx.db.insert(accounts).values({
      id: card,
      institutionId: INST,
      name: 'Acme Pair Card',
      type: 'credit',
      last4: LAST4,
    })
    const payment = (n: number, date: string, amount: string) => ({
      accountId: BANK,
      date,
      amount,
      description: `FAKE AUTOPAY ${n}`,
      // The bank-side outflow, as the Plaid sync stores it.
      plaidCategory: 'LOAN_PAYMENTS > LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
      source: 'plaid' as const,
      externalId: `fake-ext-p${n}`,
      flowType: 'expense' as const,
    })
    await ctx.db
      .insert(transactions)
      .values([
        payment(1, '2026-03-01', '-250.00'),
        payment(2, '2026-02-01', '-80.00'),
      ])
  })

  it('pairs a card payment with the bank outflow, and leaves purchases alone', async () => {
    await run(
      csv(
        line('2026-03-03', 'FAKE PAYMENT THANK YOU', '', '250.00'), // 2 days after
        line('2026-02-09', 'FAKE LATE PAYMENT', '', '80.00'), // 8 days after
        line('2026-03-05', 'FAKE COFFEE', '3.00'),
      ),
      { accountId: card, apply: true, cutoff: '2026-04-01' },
    )
    const options = { db: ctx.db, dryRun: false, accountIds: [card, BANK] }
    const summary = await runClassification(options)
    expect(summary.pairsCreated).toBeGreaterThanOrEqual(1)
    const rows = await csvRows(card)
    const by = (d: string) => rows.find((r) => r.description === d)!
    expect(by('FAKE PAYMENT THANK YOU').flowType).toBe('transfer')
    expect(by('FAKE PAYMENT THANK YOU').transferPairId).not.toBeNull()
    // Too far apart to pair: stays a positive expense until a rule marks it.
    expect(by('FAKE LATE PAYMENT')).toMatchObject({
      flowType: 'expense',
      transferPairId: null,
    })
    expect(by('FAKE COFFEE')).toMatchObject({
      flowType: 'expense',
      transferPairId: null,
    })
    // Classifying again changes nothing.
    expect((await runClassification(options)).updated).toBe(0)
  })
})

describe('the real process', () => {
  let dir: string
  let url: string
  const acct = fakeId('acct', 95)
  const FAKE_FILE = csv(
    line('2026-03-02', 'FAKE PROCESS COFFEE', '4.50'),
    line('2026-03-09', 'FAKE PROCESS REFUND', '', '12.34'),
  )
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pfd-import-'))
    const u = new URL(testDatabaseUrl())
    u.pathname = `/${ctx.name}`
    url = u.toString()
    await ctx.db.insert(accounts).values({
      id: acct,
      institutionId: INST,
      name: 'Acme Process Card',
      type: 'credit',
      last4: LAST4,
    })
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const file = (name: string, text: string) => {
    const path = join(dir, name)
    writeFileSync(path, text)
    return path
  }
  const exec = (
    args: string[],
    env: Record<string, string> = { DATABASE_URL: url },
  ) =>
    spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/importCsv.ts', ...args],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH ?? '',
          SystemRoot: process.env.SystemRoot ?? '',
          ...env,
        },
      },
    )
  const SECRETS = [
    'FAKE PROCESS',
    '4.50',
    '12.34',
    LAST4,
    '2026-03-02',
    '2026-03-09',
    'pfd-import',
  ]

  it('dry run, apply, then apply again, printing counts only', () => {
    const path = file('fake.csv', FAKE_FILE)
    const dry = exec([path, acct, '--cutoff', '2026-04-01'])
    expect(dry.status).toBe(0)
    expect(dry.stdout).toContain('Dry run, nothing written')
    expect(dry.stdout).toContain('To import: 2')
    expect(dry.stdout).toContain('  2026-03: 2')
    expect(dry.stderr).toBe('')

    const applied = exec([path, acct, '--apply', '--cutoff', '2026-04-01'])
    expect(applied.status).toBe(0)
    expect(applied.stdout).toContain('Applied.')
    expect(applied.stdout).toContain('Imported: 2')

    const again = exec([path, acct, '--apply', '--cutoff', '2026-04-01'])
    expect(again.status).toBe(0)
    expect(again.stdout).toContain('Imported: 0')

    for (const out of [dry, applied, again]) {
      for (const secret of SECRETS) {
        expect(out.stdout + out.stderr).not.toContain(secret)
      }
    }
  })

  it('refuses bad arguments with the usage line before reading anything', () => {
    const missing = join(dir, 'does-not-exist.csv')
    for (const args of [
      [],
      [missing],
      [missing, 'not-a-uuid'],
      [missing, acct, '--nope'],
    ]) {
      const r = exec(args, {})
      expect(r.status).toBe(1)
      expect(r.stderr.trim()).toBe(
        'Usage: import:csv <file> <account-uuid> [--backfill-categories] [--apply] [--cutoff YYYY-MM-DD]',
      )
      expect(r.stdout).toBe('')
    }
  })

  it('a missing file says so without echoing the path', () => {
    const missing = join(dir, 'secret-name-xyz.csv')
    const r = exec([missing, acct, '--cutoff', '2026-04-01'])
    expect(r.status).toBe(1)
    expect(r.stderr.trim()).toBe('The file could not be read')
    expect(r.stderr + r.stdout).not.toContain('secret-name-xyz')
  })

  it('with no database setting it names the variable only', () => {
    const r = exec(
      [file('f2.csv', FAKE_FILE), acct, '--cutoff', '2026-04-01'],
      {},
    )
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/DATABASE_URL|Invalid environment variables/)
    expect(r.stderr + r.stdout).not.toContain('FAKE PROCESS')
  })

  it('a bad header, a wrong card and bad rows exit 1 with fixed messages', () => {
    const base = ['--apply', '--cutoff', '2026-04-01']
    const bad = exec([
      file('bad.csv', FAKE_FILE.replace('Debit', 'Debits')),
      acct,
      ...base,
    ])
    expect(bad.status).toBe(1)
    expect(bad.stderr.trim()).toBe(MESSAGES.badHeader)

    const wrong = exec([
      file(
        'wrong.csv',
        csv(line('2026-03-02', 'FAKE WRONG', '1.00', '', '4321')),
      ),
      acct,
      ...base,
    ])
    expect(wrong.status).toBe(1)
    expect(wrong.stderr.trim()).toBe(MESSAGES.cardMismatch)
    expect(wrong.stderr + wrong.stdout).not.toMatch(/4321|7788/)

    const rows = exec([
      file('rows.csv', csv(line('2026-02-30', 'FAKE BAD DATE ROW', '1.00'))),
      acct,
      ...base,
    ])
    expect(rows.status).toBe(1)
    expect(rows.stderr).toContain('Invalid rows: 1')
    expect(rows.stderr + rows.stdout).not.toContain('FAKE BAD DATE ROW')
  })
})
