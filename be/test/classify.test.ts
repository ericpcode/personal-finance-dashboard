import { eq, inArray, like, or } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Database } from '../src/db/client.js'
import {
  accounts,
  categories,
  categoryRules,
  institutions,
  transactions,
} from '../src/db/schema.js'
import {
  formatClassifySummary,
  runClassification,
} from '../src/jobs/classify.js'
import { setupTestDb } from './testDb.js'

// Fake data only. Unique per run so a long-lived test database doesn't collide.
const runId = crypto.randomUUID().slice(0, 8)
const RUN = runId.toUpperCase()
const instName = `Acme Fake Bank ${runId}`
const userCatName = `Fake User Category ${runId}`
const FAKE_PRIMARY = `FAKE_PRIMARY_${RUN}`
const FAKE_DETAILED = `FAKE_PRIMARY_${RUN}_DETAIL`
const LANDLORD = `ACME LANDLORD ${RUN}`
// Plaid codes the test creates as categories; removed again afterwards.
const PLAID_CODES = [
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'LOAN_PAYMENTS',
  'INCOME',
  'FOOD_AND_DRINK',
  'GENERAL_MERCHANDISE',
  FAKE_PRIMARY,
]

let db: Database
let close: () => Promise<void>
let acct: Record<'chk' | 'card' | 'sav', string>
let userCategoryId: string
let rentCategoryId: string

async function cleanup() {
  const insts = await db
    .select({ id: institutions.id })
    .from(institutions)
    .where(eq(institutions.name, instName))
  const instIds = insts.map((i) => i.id)
  if (instIds.length > 0) {
    const accts = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(inArray(accounts.institutionId, instIds))
    const ids = accts.map((a) => a.id)
    if (ids.length > 0) {
      await db.delete(transactions).where(inArray(transactions.accountId, ids))
      await db.delete(accounts).where(inArray(accounts.id, ids))
    }
    await db.delete(institutions).where(inArray(institutions.id, instIds))
  }
  // Rules cascade with their category. "Fake Rules" also removes any rules a
  // crashed earlier run left behind.
  await db
    .delete(categories)
    .where(
      or(
        like(categories.name, 'Fake Rules %'),
        eq(categories.name, userCatName),
      ),
    )
  const tops = await db
    .select({ id: categories.id })
    .from(categories)
    .where(inArray(categories.name, PLAID_CODES))
  if (tops.length > 0) {
    const topIds = tops.map((t) => t.id)
    // Rows in other test files may point at these; they are set to null.
    await db.delete(categories).where(inArray(categories.parentId, topIds))
    await db.delete(categories).where(inArray(categories.id, topIds))
  }
}

beforeAll(async () => {
  const t = await setupTestDb()
  db = t.db
  close = () => t.pool.end()
  await cleanup()

  const [inst] = await db
    .insert(institutions)
    .values({ name: instName, source: 'manual' })
    .returning({ id: institutions.id })
  const mk = async (name: string, type: 'checking' | 'credit' | 'savings') => {
    const [row] = await db
      .insert(accounts)
      .values({ institutionId: inst!.id, name, type })
      .returning({ id: accounts.id })
    return row!.id
  }
  acct = {
    chk: await mk('Fake checking', 'checking'),
    card: await mk('Fake card', 'credit'),
    sav: await mk('Fake savings', 'savings'),
  }
  const [userCat] = await db
    .insert(categories)
    .values({ name: userCatName })
    .returning({ id: categories.id })
  userCategoryId = userCat!.id
  const [rulesCat] = await db
    .insert(categories)
    .values({ name: `Fake Rules ${runId}` })
    .returning({ id: categories.id })
  rentCategoryId = rulesCat!.id
})

afterAll(async () => {
  if (db) await cleanup()
  await close?.()
})

let n = 0
async function addTx(
  account: keyof typeof acct,
  amount: string,
  date: string,
  extra: Partial<typeof transactions.$inferInsert> = {},
) {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: acct[account],
      amount,
      date,
      description: 'FAKE STORE',
      plaidCategory: 'GENERAL_MERCHANDISE > GENERAL_MERCHANDISE_OTHER',
      source: 'plaid',
      externalId: `fake-classify-${runId}-${++n}`,
      flowType: 'expense',
      ...extra,
    })
    .returning({ id: transactions.id })
  return row!.id
}

const getTx = async (id: string) =>
  (await db.select().from(transactions).where(eq(transactions.id, id)))[0]!

const allRows = () =>
  db
    .select()
    .from(transactions)
    .where(inArray(transactions.accountId, Object.values(acct)))

const classify = (dryRun = false) =>
  runClassification({ db, dryRun, accountIds: Object.values(acct) })

describe('runClassification', () => {
  const ids: Record<string, string> = {}

  it('dry run computes counts and writes nothing', async () => {
    ids.payOut = await addTx('chk', '-500.00', '2026-03-01', {
      description: 'FAKE CARD AUTOPAY',
      plaidCategory: 'LOAN_PAYMENTS > LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
    })
    ids.payIn = await addTx('card', '500.00', '2026-03-03', {
      description: 'FAKE PAYMENT THANK YOU',
      plaidCategory: 'TRANSFER_IN > TRANSFER_IN_ACCOUNT_TRANSFER',
    })
    ids.p2p = await addTx('chk', '40.00', '2026-03-04', {
      description: 'ZELLE PAYMENT FROM FAKE SENDER',
      plaidCategory: 'INCOME > INCOME_OTHER_INCOME',
      flowType: 'income',
    })
    ids.rent = await addTx('chk', '-1500.00', '2026-03-05', {
      description: `${LANDLORD} ONLINE PMT`,
      plaidCategory: 'TRANSFER_OUT > TRANSFER_OUT_ACCOUNT_TRANSFER',
    })
    ids.manual = await addTx('chk', '-20.00', '2026-03-06', {
      description: `${LANDLORD} FEE`,
      categoryId: userCategoryId,
      categorySource: 'manual',
      flowType: 'income',
    })
    ids.fake = await addTx('chk', '-3.00', '2026-03-07', {
      plaidCategory: `${FAKE_PRIMARY} > ${FAKE_DETAILED}`,
    })
    // Same amount, opposite sign, 1 day apart, but neither is a transfer.
    ids.refund = await addTx('sav', '25.99', '2026-03-08', {
      plaidCategory: 'GENERAL_MERCHANDISE > GENERAL_MERCHANDISE_OTHER',
    })
    ids.buy = await addTx('chk', '-25.99', '2026-03-09', {
      plaidCategory: 'FOOD_AND_DRINK > FOOD_AND_DRINK_RESTAURANT',
    })
    ids.pendingIn = await addTx('sav', '77.00', '2026-03-10', {
      pending: true,
      plaidCategory: 'TRANSFER_IN > TRANSFER_IN_ACCOUNT_TRANSFER',
    })
    ids.pendingOut = await addTx('chk', '-77.00', '2026-03-10', {
      plaidCategory: 'TRANSFER_OUT > TRANSFER_OUT_ACCOUNT_TRANSFER',
    })

    await db.insert(categoryRules).values([
      {
        priority: 20,
        matchField: 'description',
        matchType: 'contains',
        pattern: 'never matches anything fake',
        categoryId: rentCategoryId,
      },
      {
        // Lower priority number wins over the rule above.
        priority: 10,
        matchField: 'description',
        matchType: 'regex',
        pattern: `^${LANDLORD}\\b`,
        minAmount: '-2000.00',
        maxAmount: '-1000.00',
        categoryId: rentCategoryId,
        flowType: 'expense',
      },
      {
        priority: 5,
        matchField: 'description',
        matchType: 'regex',
        pattern: '(unclosed',
        categoryId: rentCategoryId,
      },
    ])

    const before = await allRows()
    const s = await classify(true)
    expect(s).toMatchObject({
      pairsCreated: 1,
      healed: 0,
      invalidRules: 1,
      categorizedByRule: 1,
    })
    expect(s.categoriesCreated).toBeGreaterThan(0)
    expect(s.updated).toBeGreaterThan(0)
    expect(await allRows()).toEqual(before)
    expect(
      await db
        .select()
        .from(categories)
        .where(eq(categories.name, FAKE_PRIMARY)),
    ).toHaveLength(0)
  })

  it('classifies, pairs, and categorizes', async () => {
    const s = await classify()
    expect(s).toMatchObject({
      pairsCreated: 1,
      ambiguous: 0,
      healed: 0,
      categorizedByRule: 1,
      invalidRules: 1,
    })

    // Card payment pair.
    const payOut = await getTx(ids.payOut!)
    const payIn = await getTx(ids.payIn!)
    expect(payOut.flowType).toBe('transfer')
    expect(payIn.flowType).toBe('transfer')
    expect(payOut.transferPairId).not.toBeNull()
    expect(payOut.transferPairId).toBe(payIn.transferPairId)

    // Peer-to-peer inbound defaults to expense over Plaid's INCOME.
    expect((await getTx(ids.p2p!)).flowType).toBe('expense')

    // Rule: in range, highest priority, sets category and flow.
    expect(await getTx(ids.rent!)).toMatchObject({
      categoryId: rentCategoryId,
      categorySource: 'rule',
      flowType: 'expense',
      transferPairId: null,
    })

    // Manual rows are never touched, even when a rule's text matches.
    expect(await getTx(ids.manual!)).toMatchObject({
      categoryId: userCategoryId,
      categorySource: 'manual',
      flowType: 'income',
    })

    // Plaid categories: primary top-level, detailed as its child.
    const [top] = await db
      .select()
      .from(categories)
      .where(eq(categories.name, FAKE_PRIMARY))
    const [child] = await db
      .select()
      .from(categories)
      .where(eq(categories.name, FAKE_DETAILED))
    expect(top?.parentId).toBeNull()
    expect(child?.parentId).toBe(top?.id)
    expect(await getTx(ids.fake!)).toMatchObject({
      categoryId: child?.id,
      categorySource: 'plaid',
    })

    // Category gate: refund and purchase are not paired.
    expect((await getTx(ids.refund!)).transferPairId).toBeNull()
    expect((await getTx(ids.buy!)).transferPairId).toBeNull()
    // Pending legs are excluded.
    expect((await getTx(ids.pendingOut!)).transferPairId).toBeNull()
  })

  it('is idempotent: a second run changes nothing', async () => {
    const before = await allRows()
    const s = await classify()
    expect(s).toMatchObject({
      pairsCreated: 0,
      healed: 0,
      categoriesCreated: 0,
      categorizedFromPlaid: 0,
      categorizedByRule: 0,
      updated: 0,
    })
    expect(await allRows()).toEqual(before)
  })

  it('heals a pair when one leg is removed', async () => {
    await db.delete(transactions).where(eq(transactions.id, ids.payIn!))
    const s = await classify()
    expect(s.healed).toBe(1)
    expect(await getTx(ids.payOut!)).toMatchObject({
      flowType: 'expense',
      transferPairId: null,
    })
    // And is stable afterwards.
    expect((await classify()).updated).toBe(0)
  })

  it('prints counts only', async () => {
    const lines = [
      ...formatClassifySummary(await classify(true), true),
      ...formatClassifySummary(await classify(), false),
    ]
    const text = lines.join('\n')
    for (const secret of [
      'ZELLE',
      'FAKE',
      LANDLORD,
      runId,
      ...Object.values(acct),
    ]) {
      expect(text).not.toContain(secret)
    }
    expect(text).not.toMatch(/\d\.\d/)
    expect(lines[0]).toMatch(
      /^Dry run, nothing written\. Transfers: \d+ pairs would be created/,
    )
  })
})
