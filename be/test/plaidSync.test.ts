import { eq, inArray, like } from 'drizzle-orm'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest'
import type { Database } from '../src/db/client.js'
import {
  accounts,
  balanceSnapshots,
  categories,
  institutions,
  plaidItems,
  transactions,
} from '../src/db/schema.js'
import type { PlaidSyncClient } from '../src/plaid/client.js'
import { PlaidSyncError, syncPlaid } from '../src/plaid/sync.js'
import { createTokenCrypto } from '../src/security/tokenCrypto.js'
import { setupTestDb } from './testDb.js'

// Obviously fake key and data. No network, no real values anywhere.
const FAKE_KEY = Buffer.from('fake-test-key-do-not-use-0000000', 'utf8')
const fakeCrypto = createTokenCrypto(FAKE_KEY)

const runId = crypto.randomUUID().slice(0, 8)
const instPrefix = `Acme Fake Bank ${runId}`
const itemPrefix = `fake-item-${runId}`
const acctPrefix = `fake-acct-${runId}`
const txPrefix = `fake-tx-${runId}`
const catName = `Fake Category ${runId}`
const RAW_MESSAGE = `raw-error-message-${runId}`
const MERCHANT = `Fake Merchant ${runId}`
const TODAY = new Date(2026, 5, 15, 12, 0, 0)

let db: Database
let close: () => Promise<void>
let output: string[]

const tokenFor = (n: string) => `access-fake-${runId}-${n}`

interface FakeAccount {
  id: string
  type: string
  subtype: string | null
  mask: string | null
  current: number | null
}
interface FakeTx {
  id: string
  account: string
  amount: number
  primary?: string
  name?: string
}
interface FakePage {
  added?: FakeTx[]
  modified?: FakeTx[]
  removed?: { id: string; account: string }[]
  next: string
  more?: boolean
}
interface FakeItem {
  accounts: FakeAccount[]
  products?: string[]
  accountsError?: unknown
  /** Called per /transactions/sync request; may throw. */
  sync?: (cursor: string | undefined, call: number) => FakePage
}

/** Mimics the SDK's errors: a body with error_code, and a secret message. */
class FakePlaidError extends Error {
  readonly statusCode = 400
  readonly body: { error_code: string }
  constructor(code: string) {
    super(RAW_MESSAGE)
    this.body = { error_code: code }
  }
}

function toTx(t: FakeTx) {
  return {
    transaction_id: `${txPrefix}-${t.id}`,
    account_id: `${acctPrefix}-${t.account}`,
    amount: t.amount,
    date: '2026-06-01',
    name: t.name ?? `FAKE PAYEE ${t.id}`,
    merchant_name: MERCHANT,
    pending: false,
    personal_finance_category: {
      primary: t.primary ?? 'GENERAL_MERCHANDISE',
      detailed: `${t.primary ?? 'GENERAL_MERCHANDISE'}_OTHER`,
    },
  }
}

/** Fake Plaid client keyed by the decrypted fake access token. */
function fakePlaid(items: Record<string, FakeItem>) {
  const syncCalls: { token: string; cursor: string | undefined }[] = []
  const counters: Record<string, number> = {}
  const itemFor = (token: string) => {
    const item = items[token]
    if (!item) throw new Error('unexpected token in fake')
    return item
  }
  const client = {
    accounts: {
      get: async ({ access_token }: { access_token: string }) => {
        const item = itemFor(access_token)
        if (item.accountsError) throw item.accountsError
        return {
          accounts: item.accounts.map((a) => ({
            account_id: `${acctPrefix}-${a.id}`,
            name: `Fake ${a.type} ${a.id}`,
            mask: a.mask,
            type: a.type,
            subtype: a.subtype,
            balances: { current: a.current, available: null },
          })),
          item: {
            products: item.products ?? ['transactions'],
            billed_products: [],
          },
        }
      },
    },
    transactions: {
      sync: async (req: { access_token: string; cursor?: string }) => {
        syncCalls.push({ token: req.access_token, cursor: req.cursor })
        const item = itemFor(req.access_token)
        counters[req.access_token] = (counters[req.access_token] ?? 0) + 1
        const page = item.sync?.(req.cursor, counters[req.access_token] ?? 0)
        return {
          added: (page?.added ?? []).map(toTx),
          modified: (page?.modified ?? []).map(toTx),
          removed: (page?.removed ?? []).map((r) => ({
            transaction_id: `${txPrefix}-${r.id}`,
            account_id: `${acctPrefix}-${r.account}`,
          })),
          next_cursor: page?.next ?? req.cursor ?? 'cursor-empty',
          has_more: page?.more ?? false,
        }
      },
    },
  }
  return { client: client as unknown as PlaidSyncClient, syncCalls }
}

async function makeItem(n: string, source: 'plaid' | 'manual' = 'plaid') {
  const [inst] = await db
    .insert(institutions)
    .values({ name: `${instPrefix} ${n}`, source })
    .returning({ id: institutions.id })
  if (!inst) throw new Error('institution insert failed')
  await db.insert(plaidItems).values({
    institutionId: inst.id,
    plaidItemId: `${itemPrefix}-${n}`,
    accessTokenEncrypted: fakeCrypto.encryptToken(
      tokenFor(n),
      `${itemPrefix}-${n}`,
    ),
  })
  return inst.id
}

function run(plaid: PlaidSyncClient, extra: { onlyInstitution?: string } = {}) {
  return syncPlaid({
    plaid,
    db,
    decrypt: fakeCrypto.decryptToken,
    // Other test files share this database: only touch this run's items.
    onlyPlaidItemIds: ['1', '2', '3', '4'].map((n) => `${itemPrefix}-${n}`),
    now: () => TODAY,
    log: (line) => output.push(line),
    ...extra,
  })
}

const itemRow = async (n: string) =>
  (
    await db
      .select()
      .from(plaidItems)
      .where(eq(plaidItems.plaidItemId, `${itemPrefix}-${n}`))
  )[0]

const txRows = async (n: string) => {
  const inst = await db
    .select({ id: institutions.id })
    .from(institutions)
    .where(eq(institutions.name, `${instPrefix} ${n}`))
  const accts = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      inArray(
        accounts.institutionId,
        inst.map((i) => i.id),
      ),
    )
  if (accts.length === 0) return []
  return db
    .select()
    .from(transactions)
    .where(
      inArray(
        transactions.accountId,
        accts.map((a) => a.id),
      ),
    )
}

async function cleanup() {
  const insts = await db
    .select({ id: institutions.id })
    .from(institutions)
    .where(like(institutions.name, `${instPrefix}%`))
  const ids = insts.map((i) => i.id)
  if (ids.length > 0) {
    const accts = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(inArray(accounts.institutionId, ids))
    const acctIds = accts.map((a) => a.id)
    if (acctIds.length > 0) {
      await db
        .delete(transactions)
        .where(inArray(transactions.accountId, acctIds))
      await db
        .delete(balanceSnapshots)
        .where(inArray(balanceSnapshots.accountId, acctIds))
      await db.delete(accounts).where(inArray(accounts.id, acctIds))
    }
    await db.delete(plaidItems).where(inArray(plaidItems.institutionId, ids))
    await db.delete(institutions).where(inArray(institutions.id, ids))
  }
  await db.delete(categories).where(eq(categories.name, catName))
}

beforeAll(async () => {
  const testDb = await setupTestDb()
  db = testDb.db
  close = () => testDb.pool.end()
})

beforeEach(async () => {
  output = []
  await cleanup()
})

afterEach(() => {
  // Every test: nothing sensitive may have reached the output.
  const text = output.join('\n')
  for (const secret of [
    'access-fake',
    itemPrefix,
    acctPrefix,
    txPrefix,
    MERCHANT,
    RAW_MESSAGE,
    'FAKE PAYEE',
    'v1:',
  ]) {
    expect(text).not.toContain(secret)
  }
  // No money amounts of any kind (digits with a decimal part).
  expect(text).not.toMatch(/\d+\.\d{2}/)
})

afterAll(async () => {
  if (db) await cleanup()
  await close?.()
})

const basicAccounts: FakeAccount[] = [
  {
    id: 'chk',
    type: 'depository',
    subtype: 'checking',
    mask: '0001',
    current: 1500.25,
  },
  {
    id: 'cc',
    type: 'credit',
    subtype: 'credit card',
    mask: '12',
    current: 320.1,
  },
]

describe('syncPlaid', () => {
  it('upserts accounts and balances, flips signs, and saves the cursor', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: basicAccounts,
        sync: () => ({
          added: [
            { id: 'a', account: 'chk', amount: 12.5 },
            { id: 'b', account: 'chk', amount: -2000, primary: 'INCOME' },
            { id: 'c', account: 'cc', amount: 40 },
          ],
          next: 'cur-1',
        }),
      },
    })

    const summary = await run(client)
    expect(summary).toEqual({
      items: 1,
      failed: 0,
      accounts: 2,
      added: 3,
      modified: 0,
      removed: 0,
    })

    const accts = await db
      .select()
      .from(accounts)
      .where(like(accounts.plaidAccountId, `${acctPrefix}%`))
    const chk = accts.find((a) => a.plaidAccountId === `${acctPrefix}-chk`)
    const cc = accts.find((a) => a.plaidAccountId === `${acctPrefix}-cc`)
    expect(chk).toMatchObject({ type: 'checking', last4: '0001' })
    expect(cc).toMatchObject({ type: 'credit', last4: null })

    const snaps = await db
      .select()
      .from(balanceSnapshots)
      .where(
        inArray(
          balanceSnapshots.accountId,
          accts.map((a) => a.id),
        ),
      )
    const snapFor = (id?: string) => snaps.find((s) => s.accountId === id)
    expect(snapFor(chk?.id)).toMatchObject({
      balance: '1500.25',
      date: '2026-06-15',
    })
    // Plaid reports debt as positive; we store it negative.
    expect(snapFor(cc?.id)?.balance).toBe('-320.10')

    const rows = await txRows('1')
    const byId = (id: string) =>
      rows.find((r) => r.externalId === `${txPrefix}-${id}`)
    expect(byId('a')).toMatchObject({
      amount: '-12.50',
      flowType: 'expense',
      source: 'plaid',
      dedupeKey: null,
      categoryId: null,
      categorySource: null,
      plaidCategory: 'GENERAL_MERCHANDISE > GENERAL_MERCHANDISE_OTHER',
      merchant: MERCHANT,
    })
    expect(byId('b')).toMatchObject({ amount: '2000.00', flowType: 'income' })
    expect(byId('c')?.amount).toBe('-40.00')
    expect((await itemRow('1'))?.syncCursor).toBe('cur-1')
  })

  it('applies modified and removed, keeping manual category and flow_type', async () => {
    await makeItem('1')
    const pages: FakePage[] = [
      {
        added: [
          { id: 'a', account: 'chk', amount: 10 },
          { id: 'b', account: 'chk', amount: 20 },
        ],
        next: 'cur-1',
      },
      {
        modified: [
          { id: 'a', account: 'chk', amount: 11.75, name: 'FAKE PAYEE EDITED' },
        ],
        removed: [{ id: 'b', account: 'chk' }],
        next: 'cur-2',
      },
    ]
    let i = 0
    const { client, syncCalls } = fakePlaid({
      [tokenFor('1')]: {
        accounts: basicAccounts,
        sync: () => pages[i++] ?? { next: 'x' },
      },
    })

    await run(client)

    // Simulate a manual category and a rule-assigned flow type.
    const [cat] = await db
      .insert(categories)
      .values({ name: catName })
      .returning({ id: categories.id })
    await db
      .update(transactions)
      .set({
        categoryId: cat?.id,
        categorySource: 'manual',
        flowType: 'transfer',
      })
      .where(eq(transactions.externalId, `${txPrefix}-a`))

    const second = await run(client)
    expect(second).toMatchObject({ added: 0, modified: 1, removed: 1 })
    expect(syncCalls.map((c) => c.cursor)).toEqual([undefined, 'cur-1'])

    const rows = await txRows('1')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      externalId: `${txPrefix}-a`,
      amount: '-11.75',
      description: 'FAKE PAYEE EDITED',
      categoryId: cat?.id,
      categorySource: 'manual',
      flowType: 'transfer',
    })
    expect((await itemRow('1'))?.syncCursor).toBe('cur-2')
  })

  it('is idempotent when Plaid has nothing new', async () => {
    await makeItem('1')
    let call = 0
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: basicAccounts,
        sync: () =>
          call++ === 0
            ? { added: [{ id: 'a', account: 'chk', amount: 5 }], next: 'cur-1' }
            : { next: 'cur-1' },
      },
    })
    await run(client)
    const before = {
      accts: await db
        .select()
        .from(accounts)
        .where(like(accounts.plaidAccountId, `${acctPrefix}%`)),
      txs: await txRows('1'),
      snaps: await db.select().from(balanceSnapshots),
    }

    const again = await run(client)
    expect(again).toMatchObject({
      added: 0,
      modified: 0,
      removed: 0,
      failed: 0,
    })

    expect(
      await db
        .select()
        .from(accounts)
        .where(like(accounts.plaidAccountId, `${acctPrefix}%`)),
    ).toEqual(before.accts)
    expect(await txRows('1')).toEqual(before.txs)
    expect(await db.select().from(balanceSnapshots)).toEqual(before.snaps)
  })

  it('saves the cursor only after everything applied', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: basicAccounts,
        sync: () => ({
          added: [
            { id: 'a', account: 'chk', amount: 5 },
            // Unknown account: the apply step fails after the first row.
            { id: 'b', account: 'nope', amount: 6 },
          ],
          next: 'cur-1',
        }),
      },
    })

    const summary = await run(client)
    expect(summary.failed).toBe(1)
    expect(output[0]).toContain('failed (UNKNOWN_ACCOUNT)')
    expect((await itemRow('1'))?.syncCursor).toBeNull()
    expect(await txRows('1')).toHaveLength(0)
    expect((await itemRow('1'))?.status).toBe('active')
  })

  it('restarts from the saved cursor on mutation during pagination', async () => {
    await makeItem('1')
    const { client, syncCalls } = fakePlaid({
      [tokenFor('1')]: {
        accounts: basicAccounts,
        sync: (cursor, call) => {
          if (call === 2)
            throw new FakePlaidError(
              'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION',
            )
          if (cursor === undefined) {
            return {
              added: [{ id: 'a', account: 'chk', amount: 1 }],
              next: 'cur-1',
              more: true,
            }
          }
          return {
            added: [{ id: 'b', account: 'chk', amount: 2 }],
            next: 'cur-2',
          }
        },
      },
    })

    const summary = await run(client)
    expect(summary).toMatchObject({ failed: 0, added: 2 })
    // page 1, page 2 (mutation), restart: page 1, page 2.
    expect(syncCalls.map((c) => c.cursor)).toEqual([
      undefined,
      'cur-1',
      undefined,
      'cur-1',
    ])
    expect(await txRows('1')).toHaveLength(2)
    expect((await itemRow('1'))?.syncCursor).toBe('cur-2')
  })

  it('marks login_required and continues with the other items', async () => {
    await makeItem('1')
    await makeItem('2')
    await makeItem('3')
    await makeItem('4')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [],
        accountsError: new FakePlaidError('ITEM_LOGIN_REQUIRED'),
      },
      [tokenFor('2')]: {
        accounts: basicAccounts.slice(0, 1).map((a) => ({ ...a, id: 'two' })),
        sync: () => ({
          added: [{ id: 'x', account: 'two', amount: 3 }],
          next: 'cur-1',
        }),
      },
      [tokenFor('3')]: {
        accounts: [],
        accountsError: new FakePlaidError('RATE_LIMIT_EXCEEDED'),
      },
      [tokenFor('4')]: {
        accounts: [],
        accountsError: new FakePlaidError('INVALID_ACCESS_TOKEN'),
      },
    })

    const summary = await run(client)
    expect(summary).toMatchObject({ items: 4, failed: 3, added: 1 })
    expect((await itemRow('1'))?.status).toBe('login_required')
    expect((await itemRow('2'))?.status).toBe('active')
    expect((await itemRow('3'))?.status).toBe('active')
    expect((await itemRow('4'))?.status).toBe('error')
    expect((await itemRow('2'))?.syncCursor).toBe('cur-1')

    const text = output.join('\n')
    expect(text).toContain(`${instPrefix} 1: failed (ITEM_LOGIN_REQUIRED)`)
    expect(text).toContain(`${instPrefix} 3: failed (RATE_LIMIT_EXCEEDED)`)
    expect(text).toContain(`${instPrefix} 4: failed (INVALID_ACCESS_TOKEN)`)

    // Login-required items are not retried until the owner re-activates them.
    const next = await run(client)
    // Items 2 and 3 are still active; 1 and 4 are skipped.
    expect(next.items).toBe(2)
  })

  it('refuses to write plaid_account_id under a non-Plaid institution', async () => {
    await makeItem('1', 'manual')
    const { client } = fakePlaid({
      [tokenFor('1')]: { accounts: basicAccounts },
    })
    const summary = await run(client)
    expect(summary.failed).toBe(1)
    expect(output[0]).toContain('failed (INSTITUTION_NOT_PLAID)')
    expect(
      await db
        .select()
        .from(accounts)
        .where(like(accounts.plaidAccountId, `${acctPrefix}%`)),
    ).toHaveLength(0)
  })

  it('skips transactions for items without the transactions product', async () => {
    await makeItem('1')
    const { client, syncCalls } = fakePlaid({
      [tokenFor('1')]: { accounts: basicAccounts, products: ['investments'] },
    })
    const summary = await run(client)
    expect(summary).toMatchObject({ accounts: 2, added: 0, failed: 0 })
    expect(syncCalls).toHaveLength(0)
    expect((await itemRow('1'))?.syncCursor).toBeNull()
  })

  it('syncs one institution with onlyInstitution', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client } = fakePlaid({
      [tokenFor('1')]: { accounts: [{ ...basicAccounts[0]!, id: 'one' }] },
      [tokenFor('2')]: { accounts: [{ ...basicAccounts[0]!, id: 'two' }] },
    })
    const summary = await run(client, {
      onlyInstitution: `${instPrefix} 2`.toUpperCase(),
    })
    expect(summary).toMatchObject({ items: 1, accounts: 1 })
    const accts = await db
      .select()
      .from(accounts)
      .where(like(accounts.plaidAccountId, `${acctPrefix}%`))
    expect(accts.map((a) => a.plaidAccountId)).toEqual([`${acctPrefix}-two`])

    await expect(
      run(client, { onlyInstitution: `${instPrefix} nope` }),
    ).rejects.toThrow(PlaidSyncError)
  })

  it('prints only institution names, counts, and error codes', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: basicAccounts,
        sync: () => ({
          added: [{ id: 'a', account: 'chk', amount: 1234.56 }],
          next: 'cur-1',
        }),
      },
      [tokenFor('2')]: {
        accounts: [],
        accountsError: new FakePlaidError('INTERNAL_SERVER_ERROR'),
      },
    })
    await run(client)
    expect(output).toEqual([
      `${instPrefix} 1: 2 accounts upserted, transactions 1 added / 0 modified / 0 removed`,
      `${instPrefix} 2: failed (INTERNAL_SERVER_ERROR)`,
      'Total: 1/2 institutions synced, 2 accounts upserted, transactions 1 added / 0 modified / 0 removed, 1 failed',
    ])
    // The afterEach hook also checks for tokens, ids, amounts and messages.
  })
})
