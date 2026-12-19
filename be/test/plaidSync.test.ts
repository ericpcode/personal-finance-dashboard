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
  holdings,
  institutions,
  plaidItems,
  trades,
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
const itxPrefix = `fake-itx-${runId}`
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
  /** /investments/holdings/get result, or an error to throw. */
  holdings?: FakeHoldingsResult | Error
  /** /investments/transactions/get handler; may throw. */
  trades?: (req: TradeRequest) => FakeTrade_[]
  /** Accounts the trades response lists beyond the requested ones. */
  tradesExtraAccounts?: FakeExtraAccount[]
}

interface FakeSecurity {
  id: string
  ticker: string | null
  name: string
  type: string
}
interface FakeHolding {
  account: string
  security: string
  quantity: number | null
  price: number | null
  value: number | null
  cost: number | null
  /** institution_price_datetime; left out of the response when undefined. */
  priceDatetime?: string | null
}
/** An account an investments response lists but accounts/get didn't. */
interface FakeExtraAccount {
  id: string
  type: string
  subtype: string | null
}
interface FakeHoldingsResult {
  accounts: string[]
  /** Listed in the response only; accounts/get never returned them. */
  extraAccounts?: FakeExtraAccount[]
  holdings: FakeHolding[]
  securities: FakeSecurity[]
}
interface FakeTrade_ {
  id: string
  account: string
  security: string | null
  type: string
  subtype: string
  amount: number | null
  quantity?: number | null
  price?: number | null
  fees?: number | null
  date?: string
}
interface TradeRequest {
  start: string
  end: string
  accountIds: string[]
  offset: number
  count: number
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

const secPrefix = `fake-sec-${runId}`
const SEC_NAME = `Fake Security Name ${runId}`
const TICKER = `FAKETKR${runId.toUpperCase()}`

function investmentAccountBody(
  id: string,
  type: string,
  subtype: string | null,
) {
  return {
    account_id: `${acctPrefix}-${id}`,
    name: `Fake account ${id}`,
    mask: '0002',
    type,
    subtype,
  }
}

function toSecurity(x: FakeSecurity) {
  return {
    security_id: `${secPrefix}-${x.id}`,
    ticker_symbol: x.ticker,
    name: x.name,
    type: x.type,
  }
}

function toInvTx(t: FakeTrade_) {
  return {
    investment_transaction_id: `${itxPrefix}-${t.id}`,
    account_id: `${acctPrefix}-${t.account}`,
    security_id: t.security === null ? null : `${secPrefix}-${t.security}`,
    date: t.date ?? '2026-06-01',
    name: 'FAKE INVESTMENT ROW',
    quantity: t.quantity ?? null,
    amount: t.amount,
    price: t.price ?? null,
    fees: t.fees ?? null,
    type: t.type,
    subtype: t.subtype,
  }
}

/** Fake Plaid client keyed by the decrypted fake access token. */
function fakePlaid(items: Record<string, FakeItem>) {
  const syncCalls: { token: string; cursor: string | undefined }[] = []
  const holdingsCalls: string[] = []
  const tradeCalls: TradeRequest[] = []
  /** The fake server never returns more than this many rows per call. */
  const serverMax = 2
  const counters: Record<string, number> = {}
  const itemFor = (token: string) => {
    const item = items[token]
    if (!item) throw new Error('unexpected token in fake')
    return item
  }
  const client: Record<string, unknown> & { investments?: never } = {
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
  const investments = {
    getHoldings: async ({ access_token }: { access_token: string }) => {
      holdingsCalls.push(access_token)
      const item = itemFor(access_token)
      const h = item.holdings
      if (h instanceof Error) throw h
      const r = h ?? { accounts: [], holdings: [], securities: [] }
      return {
        accounts: [
          ...r.accounts.map((a) => {
            const known = item.accounts.find((x) => x.id === a)
            return investmentAccountBody(
              a,
              known?.type ?? 'investment',
              known?.subtype ?? 'brokerage',
            )
          }),
          ...(r.extraAccounts ?? []).map((x) =>
            investmentAccountBody(x.id, x.type, x.subtype),
          ),
        ],
        holdings: r.holdings.map((x) => ({
          account_id: `${acctPrefix}-${x.account}`,
          security_id: `${secPrefix}-${x.security}`,
          quantity: x.quantity,
          institution_price: x.price,
          institution_value: x.value,
          cost_basis: x.cost,
          ...(x.priceDatetime === undefined
            ? {}
            : { institution_price_datetime: x.priceDatetime }),
        })),
        securities: r.securities.map(toSecurity),
      }
    },
    getTransactions: async (req: {
      access_token: string
      start_date: string
      end_date: string
      options: { account_ids: string[]; count: number; offset: number }
    }) => {
      const item = itemFor(req.access_token)
      const call: TradeRequest = {
        start: req.start_date,
        end: req.end_date,
        accountIds: req.options.account_ids.map((a) =>
          a.slice(`${acctPrefix}-`.length),
        ),
        offset: req.options.offset,
        count: req.options.count,
      }
      tradeCalls.push(call)
      const all = item.trades?.(call) ?? []
      const slice = all.slice(call.offset, call.offset + serverMax)
      return {
        response: {
          accounts: [
            ...call.accountIds.map((a) => {
              const known = item.accounts.find((x) => x.id === a)
              return investmentAccountBody(
                a,
                known?.type ?? 'investment',
                known?.subtype ?? 'brokerage',
              )
            }),
            ...(item.tradesExtraAccounts ?? []).map((x) =>
              investmentAccountBody(x.id, x.type, x.subtype),
            ),
          ],
          investment_transactions: slice.map(toInvTx),
          securities: (item.holdings instanceof Error
            ? []
            : (item.holdings?.securities ?? [])
          ).map(toSecurity),
          total_investment_transactions: all.length,
        },
      }
    },
  }
  client.investments = investments as never
  return {
    client: client as unknown as PlaidSyncClient,
    syncCalls,
    holdingsCalls,
    tradeCalls,
  }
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

function run(
  plaid: PlaidSyncClient,
  extra: {
    onlyInstitution?: string
    only?: 'transactions' | 'investments'
    logDiagnostics?: (line: string) => void
  } = {},
) {
  return syncPlaid({
    plaid,
    db,
    decrypt: fakeCrypto.decryptToken,
    // Other test files share this database: only touch this run's items.
    onlyPlaidItemIds: ['1', '2', '3', '4', '5', '6'].map(
      (n) => `${itemPrefix}-${n}`,
    ),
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
      await db.delete(holdings).where(inArray(holdings.accountId, acctIds))
      await db.delete(trades).where(inArray(trades.accountId, acctIds))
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
    secPrefix,
    itxPrefix,
    SEC_NAME,
    TICKER,
    'FAKE INVESTMENT ROW',
    'ID:',
  ]) {
    expect(text).not.toContain(secret)
  }
  // No money amounts of any kind (digits with a decimal part).
  expect(text).not.toMatch(/\d\.\d/)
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
      holdings: 0,
      tradesAdded: 0,
      tradesUpdated: 0,
      accountsCreated: 0,
      accountsSkipped: 0,
      investmentsAffected: 0,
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
      'Investments item 1 of 2: not requested (NOT_IN_PRODUCTS)',
      `${instPrefix} 2: failed (INTERNAL_SERVER_ERROR)`,
      'Total: 1/2 institutions synced, 2 accounts upserted, transactions 1 added / 0 modified / 0 removed, holdings 0 upserted, trades 0 added / 0 updated, 1 failed',
    ])
    // The afterEach hook also checks for tokens, ids, amounts and messages.
  })
})

// ---------------------------------------------------------------------------
// Investments
// ---------------------------------------------------------------------------

const invAccount = (id: string, current = 5000): FakeAccount => ({
  id,
  type: 'investment',
  subtype: 'brokerage',
  mask: '0002',
  current,
})

const sec = (
  id: string,
  ticker: string | null,
  type = 'equity',
): FakeSecurity => ({ id, ticker, name: SEC_NAME, type })

const holding = (
  account: string,
  security: string,
  quantity: number | null,
  extra: Partial<FakeHolding> = {},
): FakeHolding => ({
  account,
  security,
  quantity,
  price: 10.5,
  value: quantity === null ? null : quantity * 10.5,
  cost: 90,
  ...extra,
})

const holdingRows = async (suffix: string) =>
  db
    .select()
    .from(holdings)
    .where(eq(holdings.accountId, await accountIdFor(suffix)))

async function accountIdFor(suffix: string): Promise<string> {
  const [row] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.plaidAccountId, `${acctPrefix}-${suffix}`))
  if (!row) throw new Error('account not found')
  return row.id
}

const tradeRows = async (suffix: string) =>
  db
    .select()
    .from(trades)
    .where(eq(trades.accountId, await accountIdFor(suffix)))

describe('syncPlaid investments: holdings', () => {
  it('replaces today, drops closed positions, keeps earlier days', async () => {
    await makeItem('1')
    const state: FakeHoldingsResult = {
      accounts: ['inv'],
      securities: [sec('a', TICKER), sec('b', `${TICKER}B`)],
      holdings: [
        holding('inv', 'a', 10.5, { cost: 100.25, price: 1.23456789 }),
        holding('inv', 'b', 3),
      ],
    }
    const item: FakeItem = {
      accounts: [invAccount('inv')],
      products: ['investments'],
      holdings: state,
    }
    const { client } = fakePlaid({ [tokenFor('1')]: item })

    const first = await run(client, { only: 'investments' })
    expect(first).toMatchObject({ holdings: 2, failed: 0 })

    // An earlier day's snapshot must survive.
    const invId = await accountIdFor('inv')
    await db.insert(holdings).values({
      accountId: invId,
      symbol: 'OLDDAY',
      quantity: '1',
      asOf: '2026-06-14',
    })

    let rows = await holdingRows('inv')
    const a = rows.find((r) => r.symbol === TICKER)
    expect(a).toMatchObject({
      asOf: '2026-06-15',
      quantity: '10.50000000',
      price: '1.23456789',
      costBasis: '100.25',
      marketValue: '110.25',
      securityName: SEC_NAME,
      securityType: 'equity',
    })

    // Position b closes and a changes; a second run the same day replaces.
    state.holdings = [holding('inv', 'a', 12, { cost: null })]
    const second = await run(client, { only: 'investments' })
    expect(second.holdings).toBe(1)
    rows = await holdingRows('inv')
    const today = rows.filter((r) => r.asOf === '2026-06-15')
    expect(today.map((r) => r.symbol)).toEqual([TICKER])
    expect(today[0]).toMatchObject({ quantity: '12.00000000', costBasis: null })
    expect(rows.filter((r) => r.asOf === '2026-06-14')).toHaveLength(1)
  })

  it('keys tickerless securities by ID and keeps symbols unique', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: {
          accounts: ['inv'],
          securities: [
            sec('none', null, 'cash'),
            sec('blank', '  ', 'cash'),
            sec('btc', 'BTC', 'cryptocurrency'),
            // Two securities sharing a ticker in one account.
            sec('dup1', 'DUPE'),
            sec('dup2', 'DUPE'),
          ],
          holdings: [
            holding('inv', 'none', 100),
            holding('inv', 'blank', 5),
            holding('inv', 'btc', 0.25),
            holding('inv', 'dup2', 2),
            holding('inv', 'dup1', 1),
            // No quantity: can't be stored, so it is left out.
            holding('inv', 'btc', null),
          ],
        },
      },
    })
    await run(client, { only: 'investments' })
    const symbols = (await holdingRows('inv')).map((r) => r.symbol).sort()
    expect(symbols).toEqual(
      [
        `ID:${secPrefix}-none`,
        `ID:${secPrefix}-blank`,
        'BTC',
        'DUPE',
        `ID:${secPrefix}-dup2`,
      ].sort(),
    )
    const crypto_ = (await holdingRows('inv')).find((r) => r.symbol === 'BTC')
    expect(crypto_).toMatchObject({
      quantity: '0.25000000',
      securityType: 'cryptocurrency',
    })
  })

  it('stores the price time when given, and null otherwise', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: {
          accounts: ['inv'],
          securities: [
            sec('btc', 'BTC', 'cryptocurrency'),
            sec('eq', TICKER),
            sec('mid', `${TICKER}M`),
          ],
          holdings: [
            holding('inv', 'btc', 0.5, {
              priceDatetime: '2026-06-15T14:32:05Z',
            }),
            holding('inv', 'eq', 2),
            // Plaid's placeholder midnight: not a real price time.
            holding('inv', 'mid', 1, {
              priceDatetime: '2026-06-15T00:00:00Z',
            }),
          ],
        },
      },
    })
    await run(client, { only: 'investments' })
    const rows = await holdingRows('inv')
    const by = (s: string) => rows.find((r) => r.symbol === s)
    expect(by('BTC')?.priceDatetime?.toISOString()).toBe(
      '2026-06-15T14:32:05.000Z',
    )
    expect(by(TICKER)?.priceDatetime).toBeNull()
    expect(by(`${TICKER}M`)?.priceDatetime).toBeNull()
  })

  it('handles an empty holdings response', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: { accounts: ['inv'], holdings: [], securities: [] },
      },
    })
    const summary = await run(client, { only: 'investments' })
    expect(summary).toMatchObject({ holdings: 0, failed: 0 })
    expect(await holdingRows('inv')).toHaveLength(0)
    expect(output[0]).toContain('holdings 0 upserted')
  })
})

describe('syncPlaid investments: trades', () => {
  const tradeFixtures: FakeTrade_[] = [
    {
      id: 'buy',
      account: 'inv',
      security: 'a',
      type: 'buy',
      subtype: 'buy',
      amount: 1005.5,
      quantity: 10,
      price: 100,
      fees: 5.5,
    },
    {
      id: 'sell',
      account: 'inv',
      security: 'a',
      type: 'sell',
      subtype: 'sell',
      amount: -2000,
      quantity: -5,
      price: 400,
      fees: 0,
    },
    {
      id: 'div',
      account: 'inv',
      security: 'a',
      type: 'cash',
      subtype: 'dividend',
      amount: -12.34,
    },
    {
      id: 'reinv',
      account: 'inv',
      security: 'a',
      type: 'buy',
      subtype: 'dividend reinvestment',
      amount: 12.34,
      quantity: 0.1,
      price: 123.4,
    },
    {
      id: 'int',
      account: 'inv',
      security: null,
      type: 'cash',
      subtype: 'interest',
      amount: -0.5,
    },
    {
      id: 'fee',
      account: 'inv',
      security: null,
      type: 'fee',
      subtype: 'account fee',
      amount: 3,
      fees: -3,
    },
    {
      id: 'dep',
      account: 'inv',
      security: null,
      type: 'cash',
      subtype: 'deposit',
      amount: -500,
    },
    {
      id: 'split',
      account: 'inv',
      security: 'a',
      type: 'transfer',
      subtype: 'split',
      amount: 0,
      quantity: 10,
    },
    {
      id: 'noamt',
      account: 'inv',
      security: 'a',
      type: 'buy',
      subtype: 'buy',
      amount: null,
    },
  ]

  it('maps type and sign, and skips rows with no amount', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: {
          accounts: ['inv'],
          holdings: [],
          securities: [sec('a', TICKER)],
        },
        trades: () => tradeFixtures,
      },
    })
    const summary = await run(client, { only: 'investments' })
    expect(summary).toMatchObject({
      tradesAdded: 8,
      tradesUpdated: 0,
      failed: 0,
    })

    const rows = await tradeRows('inv')
    const byId = (id: string) =>
      rows.find((r) => r.externalId === `${itxPrefix}-${id}`)
    expect(byId('buy')).toMatchObject({
      type: 'buy',
      amount: '-1005.50',
      fees: '5.50',
      quantity: '10.00000000',
      price: '100.00000000',
      symbol: TICKER,
      source: 'plaid',
      dedupeKey: null,
      date: '2026-06-01',
    })
    expect(byId('sell')).toMatchObject({
      type: 'sell',
      amount: '2000.00',
      fees: '0.00',
      quantity: '-5.00000000',
    })
    expect(byId('div')).toMatchObject({
      type: 'dividend',
      amount: '12.34',
      quantity: null,
    })
    expect(byId('reinv')).toMatchObject({ type: 'reinvest', amount: '-12.34' })
    expect(byId('int')).toMatchObject({
      type: 'interest',
      amount: '0.50',
      symbol: null,
    })
    // Fees are never negative, whatever sign the source uses.
    expect(byId('fee')).toMatchObject({
      type: 'fee',
      amount: '-3.00',
      fees: '3.00',
    })
    expect(byId('dep')).toMatchObject({ type: 'transfer', amount: '500.00' })
    expect(byId('split')).toMatchObject({ type: 'other', amount: '0.00' })
    expect(byId('noamt')).toBeUndefined()
  })

  it('backfills 365 days for new accounts and 30 days for the rest', async () => {
    await makeItem('1')
    const { client, tradeCalls } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv1'), invAccount('inv2')],
        products: ['investments'],
        holdings: { accounts: [], holdings: [], securities: [] },
        // Only inv1 has any trades.
        trades: (req) =>
          req.accountIds.includes('inv1')
            ? [
                {
                  id: 'one',
                  account: 'inv1',
                  security: null,
                  type: 'cash',
                  subtype: 'interest',
                  amount: -1,
                },
              ]
            : [],
      },
    })

    await run(client, { only: 'investments' })
    // Neither account had trades: one backfill call for both.
    expect(tradeCalls).toHaveLength(1)
    expect(tradeCalls[0]).toMatchObject({
      start: '2025-06-15',
      end: '2026-06-15',
      offset: 0,
    })
    expect(tradeCalls[0]?.accountIds.sort()).toEqual(['inv1', 'inv2'])

    tradeCalls.length = 0
    await run(client, { only: 'investments' })
    // inv1 now has trades (30-day overlap); inv2 still has none (backfill).
    expect(tradeCalls).toHaveLength(2)
    const backfill = tradeCalls.find((c) => c.start === '2025-06-15')
    const overlap = tradeCalls.find((c) => c.start === '2026-05-16')
    expect(backfill?.accountIds).toEqual(['inv2'])
    expect(overlap?.accountIds).toEqual(['inv1'])
    expect(overlap?.end).toBe('2026-06-15')
  })

  it('pages with count and offset until the total is reached', async () => {
    await makeItem('1')
    const many: FakeTrade_[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({
      id,
      account: 'inv',
      security: null,
      type: 'cash',
      subtype: 'interest',
      amount: -1,
    }))
    const { client, tradeCalls } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: { accounts: [], holdings: [], securities: [] },
        trades: () => many,
      },
    })
    const summary = await run(client, { only: 'investments' })
    expect(summary.tradesAdded).toBe(5)
    // The fake server returns 2 rows per call, so the offset follows rows seen.
    expect(tradeCalls.map((c) => c.offset)).toEqual([0, 2, 4])
    expect(tradeCalls.every((c) => c.count === 500)).toBe(true)
    expect(await tradeRows('inv')).toHaveLength(5)
  })

  it('is idempotent and only counts real changes as updates', async () => {
    await makeItem('1')
    const rowsNow: FakeTrade_[] = [
      {
        id: 'x',
        account: 'inv',
        security: null,
        type: 'cash',
        subtype: 'interest',
        amount: -1,
      },
      {
        id: 'y',
        account: 'inv',
        security: null,
        type: 'fee',
        subtype: 'account fee',
        amount: 2,
      },
    ]
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: { accounts: ['inv'], holdings: [], securities: [] },
        trades: () => rowsNow,
      },
    })
    await run(client, { only: 'investments' })
    const before = await tradeRows('inv')

    const again = await run(client, { only: 'investments' })
    expect(again).toMatchObject({ tradesAdded: 0, tradesUpdated: 0 })
    expect(await tradeRows('inv')).toEqual(before)

    // The institution corrects one row; only it counts as updated.
    rowsNow[1] = { ...rowsNow[1]!, amount: 2.5 }
    const third = await run(client, { only: 'investments' })
    expect(third).toMatchObject({ tradesAdded: 0, tradesUpdated: 1 })
    const after = await tradeRows('inv')
    expect(after).toHaveLength(2)
    expect(after.find((r) => r.externalId === `${itxPrefix}-y`)?.amount).toBe(
      '-2.50',
    )
  })
})

describe('syncPlaid investments: errors and flags', () => {
  const inv = (extra: Partial<FakeItem> = {}): FakeItem => ({
    accounts: [invAccount('inv')],
    products: ['investments'],
    holdings: {
      accounts: ['inv'],
      securities: [sec('a', TICKER)],
      holdings: [holding('inv', 'a', 1)],
    },
    trades: () => [
      {
        id: 't',
        account: 'inv',
        security: 'a',
        type: 'buy',
        subtype: 'buy',
        amount: 10,
        quantity: 1,
      },
    ],
    ...extra,
  })

  it('skips unavailable products and keeps going', async () => {
    await makeItem('1')
    await makeItem('2')
    await makeItem('3')
    await makeItem('4')
    await makeItem('5')
    const makeAccounts = (n: string) => [invAccount(`inv${n}`)]
    const only = (n: string): FakeItem => ({
      accounts: makeAccounts(n),
      products: ['investments'],
      holdings: { accounts: [`inv${n}`], holdings: [], securities: [] },
      trades: () => [],
    })
    const { client, tradeCalls } = fakePlaid({
      // 1: healthy.
      [tokenFor('1')]: {
        ...only('1'),
        trades: () => [
          {
            id: 'one',
            account: 'inv1',
            security: null,
            type: 'cash',
            subtype: 'interest',
            amount: -1,
          },
        ],
      },
      // 2: holdings not supported, trades still run.
      [tokenFor('2')]: {
        ...only('2'),
        holdings: new FakePlaidError('PRODUCTS_NOT_SUPPORTED'),
      },
      // 3: trades not ready yet.
      [tokenFor('3')]: {
        ...only('3'),
        trades: () => {
          throw new FakePlaidError('PRODUCT_NOT_READY')
        },
      },
      // 4: holdings fail with a real error, trades still run.
      [tokenFor('4')]: {
        ...only('4'),
        holdings: new FakePlaidError('RATE_LIMIT_EXCEEDED'),
      },
      // 5: login required while reading holdings.
      [tokenFor('5')]: {
        ...only('5'),
        holdings: new FakePlaidError('ITEM_LOGIN_REQUIRED'),
      },
    })

    const summary = await run(client, { only: 'investments' })
    expect(summary).toMatchObject({ items: 5, failed: 2, tradesAdded: 1 })

    const lines = output.join('\n')
    expect(lines).toContain(
      `${instPrefix} 1: 1 accounts upserted, holdings 0 upserted, trades 1 added / 0 updated`,
    )
    expect(lines).toContain(
      `${instPrefix} 2: 1 accounts upserted, holdings skipped (PRODUCTS_NOT_SUPPORTED), trades 0 added / 0 updated`,
    )
    expect(lines).toContain(
      `${instPrefix} 3: 1 accounts upserted, holdings 0 upserted, trades skipped (PRODUCT_NOT_READY)`,
    )
    expect(lines).toContain(
      `${instPrefix} 4: 1 accounts upserted, holdings failed (RATE_LIMIT_EXCEEDED), trades 0 added / 0 updated`,
    )
    expect(lines).toContain(
      `${instPrefix} 5: 1 accounts upserted, holdings failed (ITEM_LOGIN_REQUIRED)`,
    )

    expect((await itemRow('3'))?.status).toBe('active')
    expect((await itemRow('4'))?.status).toBe('active')
    expect((await itemRow('5'))?.status).toBe('login_required')
    // Item 5 kept going to trades after the holdings failure.
    expect(tradeCalls.length).toBeGreaterThanOrEqual(5)
  })

  it('treats NO_INVESTMENT_ACCOUNTS as a skip, not a failure', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: inv({
        holdings: new FakePlaidError('NO_INVESTMENT_ACCOUNTS'),
        trades: () => {
          throw new FakePlaidError('NO_INVESTMENT_ACCOUNTS')
        },
      }),
    })
    const summary = await run(client, { only: 'investments' })
    expect(summary.failed).toBe(0)
    expect(output[0]).toContain('holdings skipped (NO_INVESTMENT_ACCOUNTS)')
    expect(output[0]).toContain('trades skipped (NO_INVESTMENT_ACCOUNTS)')
  })

  it('--only picks one product; no flag runs both', async () => {
    await makeItem('1')
    const item: FakeItem = {
      ...inv(),
      products: ['transactions', 'investments'],
      sync: () => ({
        added: [{ id: 'a', account: 'inv', amount: 4 }],
        next: 'cur-1',
      }),
    }
    const { client, syncCalls, holdingsCalls } = fakePlaid({
      [tokenFor('1')]: item,
    })

    await run(client, { only: 'investments' })
    expect(syncCalls).toHaveLength(0)
    expect(holdingsCalls).toHaveLength(1)
    expect(output.at(-1)).toBe(
      'Total: 1/1 institutions synced, 1 accounts upserted, holdings 1 upserted, trades 1 added / 0 updated',
    )

    output.length = 0
    await run(client, { only: 'transactions' })
    expect(syncCalls).toHaveLength(1)
    expect(holdingsCalls).toHaveLength(1)
    expect(output.at(-1)).toBe(
      'Total: 1/1 institutions synced, 1 accounts upserted, transactions 1 added / 0 modified / 0 removed',
    )

    output.length = 0
    await run(client)
    expect(syncCalls).toHaveLength(2)
    expect(holdingsCalls).toHaveLength(2)
    expect(output.at(-1)).toContain('transactions')
    expect(output.at(-1)).toContain('holdings')
  })

  it('does not run investments for items without the product', async () => {
    await makeItem('1')
    const { client, holdingsCalls, tradeCalls } = fakePlaid({
      [tokenFor('1')]: inv({ products: ['transactions'] }),
    })
    await run(client)
    expect(holdingsCalls).toHaveLength(0)
    expect(tradeCalls).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// Accounts that only an investments response mentions
// ---------------------------------------------------------------------------

describe('syncPlaid investments: accounts missing from accounts/get', () => {
  const institutionIdFor = async (n: string) => {
    const [row] = await db
      .select({ id: institutions.id })
      .from(institutions)
      .where(eq(institutions.name, `${instPrefix} ${n}`))
    if (!row) throw new Error('institution not found')
    return row.id
  }

  const oneTrade = (account: string): FakeTrade_ => ({
    id: `t-${account}`,
    account,
    security: null,
    type: 'cash',
    subtype: 'interest',
    amount: -1,
  })

  it('creates an account that only holdings lists, and saves the rest', async () => {
    await makeItem('1')
    const { client, tradeCalls } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: {
          accounts: ['inv'],
          extraAccounts: [
            { id: 'fresh', type: 'investment', subtype: 'crypto exchange' },
          ],
          securities: [sec('a', TICKER), sec('b', null, 'cryptocurrency')],
          holdings: [holding('inv', 'a', 4), holding('fresh', 'b', 2)],
        },
        trades: (req) => req.accountIds.map((a) => oneTrade(a)),
      },
    })

    const summary = await run(client, { only: 'investments' })
    expect(summary).toMatchObject({
      failed: 0,
      holdings: 2,
      accountsCreated: 1,
      accountsSkipped: 0,
    })

    // Created under the item's institution, with the shared type mapping.
    const [fresh] = await db
      .select()
      .from(accounts)
      .where(eq(accounts.plaidAccountId, `${acctPrefix}-fresh`))
    expect(fresh).toMatchObject({
      institutionId: await institutionIdFor('1'),
      type: 'crypto',
      last4: '0002',
    })
    expect(await holdingRows('inv')).toHaveLength(1)
    expect(await holdingRows('fresh')).toHaveLength(1)

    // Trades then asked for the new account too.
    expect(tradeCalls[0]?.accountIds.sort()).toEqual(['fresh', 'inv'])
    expect(await tradeRows('fresh')).toHaveLength(1)

    expect(output[0]).toBe(
      `${instPrefix} 1: 1 accounts upserted, holdings 2 upserted, trades 2 added / 0 updated, ` +
        '1 account created from investments (investment/crypto exchange)',
    )
    expect(output.at(-1)).toContain('1 accounts created from investments')

    // A second run finds it in the database: nothing is created again.
    output.length = 0
    const again = await run(client, { only: 'investments' })
    expect(again).toMatchObject({ failed: 0, accountsCreated: 0 })
    expect(output[0]).not.toContain('created')
    expect(
      await db
        .select()
        .from(accounts)
        .where(eq(accounts.plaidAccountId, `${acctPrefix}-fresh`)),
    ).toHaveLength(1)
  })

  it('uses an existing account of another Plaid type instead of failing', async () => {
    await makeItem('1')
    // accounts/get returns it as "other", so it isn't in the investment map.
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [
          invAccount('inv'),
          { id: 'odd', type: 'other', subtype: null, mask: null, current: 10 },
        ],
        products: ['investments'],
        holdings: {
          accounts: ['inv', 'odd'],
          securities: [sec('a', TICKER)],
          holdings: [holding('inv', 'a', 1), holding('odd', 'a', 7)],
        },
      },
    })
    const summary = await run(client, { only: 'investments' })
    expect(summary).toMatchObject({
      failed: 0,
      holdings: 2,
      accountsCreated: 0,
      accountsSkipped: 0,
    })
    expect((await holdingRows('odd'))[0]?.quantity).toBe('7.00000000')
  })

  it('skips one unusable account without failing the others', async () => {
    await makeItem('1')
    await makeItem('2')
    // This account already belongs to a different institution.
    const [foreign] = await db
      .insert(accounts)
      .values({
        institutionId: await institutionIdFor('2'),
        plaidAccountId: `${acctPrefix}-foreign`,
        name: 'Fake foreign account',
        type: 'brokerage',
      })
      .returning({ id: accounts.id })
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: {
          accounts: ['inv'],
          extraAccounts: [
            { id: 'foreign', type: 'investment', subtype: 'ira' },
          ],
          securities: [sec('a', TICKER)],
          holdings: [
            holding('inv', 'a', 3),
            holding('foreign', 'a', 9),
            // Holding for an account the response never described.
            holding('ghost', 'a', 1),
          ],
        },
      },
    })
    const summary = await run(client, {
      only: 'investments',
      onlyInstitution: `${instPrefix} 1`,
    })
    expect(summary).toMatchObject({
      failed: 0,
      holdings: 1,
      accountsCreated: 0,
      accountsSkipped: 2,
    })
    expect(await holdingRows('inv')).toHaveLength(1)
    // Nothing written for the other institution's account.
    expect(
      await db
        .select()
        .from(holdings)
        .where(eq(holdings.accountId, foreign!.id)),
    ).toHaveLength(0)
    expect(output[0]).toContain(
      '2 accounts skipped in investments (investment/ira, unknown/unknown)',
    )
    expect((await itemRow('1'))?.status).toBe('active')
  })

  it('handles the same cases in the trades response', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: { accounts: ['inv'], holdings: [], securities: [] },
        tradesExtraAccounts: [
          { id: 'tnew', type: 'investment', subtype: 'roth' },
        ],
        trades: () => [
          oneTrade('inv'),
          oneTrade('tnew'),
          // Never described anywhere, so it can't be stored.
          oneTrade('ghost'),
        ],
      },
    })
    const summary = await run(client, { only: 'investments' })
    expect(summary).toMatchObject({
      failed: 0,
      tradesAdded: 2,
      accountsCreated: 1,
      accountsSkipped: 1,
    })
    expect(await tradeRows('inv')).toHaveLength(1)
    expect(await tradeRows('tnew')).toHaveLength(1)
    const [tnew] = await db
      .select()
      .from(accounts)
      .where(eq(accounts.plaidAccountId, `${acctPrefix}-tnew`))
    expect(tnew).toMatchObject({
      institutionId: await institutionIdFor('1'),
      type: 'retirement',
    })
    expect(output[0]).toContain(
      '1 account created from investments (investment/roth)',
    )
    expect(output[0]).toContain(
      '1 account skipped in investments (unknown/unknown)',
    )
  })

  it('prints only safe labels for odd Plaid values', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: {
          accounts: ['inv'],
          // Not a Plaid enum value: printed as "unknown", never echoed.
          extraAccounts: [
            {
              id: `weird-${'x'.repeat(80)}`,
              type: 'Bad Type!!',
              subtype: null,
            },
          ],
          securities: [sec('a', TICKER)],
          holdings: [holding('inv', 'a', 1)],
        },
      },
    })
    const summary = await run(client, { only: 'investments' })
    expect(summary.failed).toBe(0)
    expect(summary.holdings).toBe(1)
    // The odd account was created (it maps to "other"); its label is safe.
    expect(output[0]).toContain('(unknown/unknown)')
    expect(output[0]).not.toContain('Bad Type')
  })
})

// ---------------------------------------------------------------------------
// Investments diagnostic lines
// ---------------------------------------------------------------------------

describe('syncPlaid investments: diagnostic lines', () => {
  const diagLines = () => output.filter((l) => l.startsWith('Investments item'))
  const chk: FakeAccount = {
    id: 'chk',
    type: 'depository',
    subtype: 'checking',
    mask: '0001',
    current: 10,
  }
  const trade = (
    account: string,
    id: string,
    amount: number | null,
  ): FakeTrade_ => ({
    id,
    account,
    security: null,
    type: 'cash',
    subtype: 'interest',
    amount,
  })

  it('counts what Plaid returned, mapped, and dropped, per account', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [chk, invAccount('inv')],
        products: ['investments'],
        holdings: {
          accounts: ['inv'],
          securities: [sec('a', TICKER), sec('b', `${TICKER}B`)],
          holdings: [
            holding('inv', 'a', 1),
            holding('inv', 'b', 2),
            // No quantity: dropped with a fixed reason.
            holding('inv', 'b', null),
          ],
        },
        trades: () => [
          trade('inv', 'one', -1),
          trade('inv', 'two', -2),
          trade('inv', 'three', null),
        ],
      },
    })
    const summary = await run(client, { only: 'investments' })
    expect(summary).toMatchObject({ holdings: 2, tradesAdded: 2, failed: 0 })
    expect(diagLines()).toEqual([
      'Investments item 1 of 1: securities returned 2',
      'Investments item 1 of 1, account 2 of 2 (investment/brokerage): holdings returned 3, mapped 2, dropped 1 (no_quantity 1); securities 2; trades returned 3, mapped 2, dropped 1 (no_amount 1)',
    ])
  })

  it('tells an empty Plaid response from an account Plaid did not list', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [
          chk,
          invAccount('listed'),
          { ...invAccount('absent'), subtype: 'ira' },
        ],
        products: ['investments'],
        // Listed with no positions, and one account missing altogether.
        holdings: { accounts: ['listed'], holdings: [], securities: [] },
      },
    })
    await run(client, { only: 'investments' })
    expect(diagLines()).toEqual([
      'Investments item 1 of 1: securities returned 0',
      'Investments item 1 of 1, account 2 of 3 (investment/brokerage): holdings returned 0, mapped 0, dropped 0; securities 0; trades returned 0, mapped 0, dropped 0',
      'Investments item 1 of 1, account 3 of 3 (investment/ira): not in holdings response; trades returned 0, mapped 0, dropped 0',
    ])
  })

  it('counts holdings dropped for an account Plaid never listed', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: {
          accounts: ['inv'],
          securities: [sec('a', TICKER)],
          holdings: [holding('inv', 'a', 1), holding('ghost', 'a', 5)],
        },
      },
    })
    const summary = await run(client, { only: 'investments' })
    expect(summary.accountsSkipped).toBe(1)
    expect(diagLines()).toEqual([
      'Investments item 1 of 1: securities returned 1',
      'Investments item 1 of 1, account 1 of 2 (investment/brokerage): holdings returned 1, mapped 1, dropped 0; securities 1; trades returned 0, mapped 0, dropped 0',
      'Investments item 1 of 1, account 2 of 2 (unknown/unknown): holdings returned 1, mapped 0, dropped 1 (account_not_listed 1); securities 1; trades not requested',
    ])
  })

  it('counts holdings dropped because their account could not be used', async () => {
    await makeItem('1')
    const otherInstitution = await makeItem('2')
    await db.insert(accounts).values({
      institutionId: otherInstitution,
      plaidAccountId: `${acctPrefix}-foreign`,
      name: 'Fake foreign account',
      type: 'brokerage',
    })
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: {
          accounts: ['inv'],
          extraAccounts: [
            { id: 'foreign', type: 'investment', subtype: 'ira' },
          ],
          securities: [sec('a', TICKER)],
          holdings: [holding('inv', 'a', 3), holding('foreign', 'a', 9)],
        },
      },
    })
    await run(client, {
      only: 'investments',
      onlyInstitution: `${instPrefix} 1`,
    })
    expect(diagLines()).toContain(
      'Investments item 1 of 1, account 2 of 2 (investment/ira): holdings returned 1, mapped 0, dropped 1 (account_skipped 1); securities 1; trades not requested',
    )
  })

  it('counts trades dropped for an account nobody described', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
        holdings: { accounts: ['inv'], holdings: [], securities: [] },
        trades: () => [trade('inv', 'one', -1), trade('ghost', 'two', -1)],
      },
    })
    await run(client, { only: 'investments' })
    expect(diagLines()).toContain(
      'Investments item 1 of 1, account 2 of 2 (unknown/unknown): not in holdings response; trades returned 1, mapped 0, dropped 1 (account_skipped 1)',
    )
  })

  it('says when an item does not have investments, and says nothing with --only transactions', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: { accounts: [chk], products: ['transactions'] },
    })
    await run(client)
    expect(diagLines()).toEqual([
      'Investments item 1 of 1: not requested (NOT_IN_PRODUCTS)',
    ])

    output = []
    const withInv = fakePlaid({
      [tokenFor('1')]: {
        accounts: [invAccount('inv')],
        products: ['investments'],
      },
    })
    await run(withInv.client, { only: 'transactions' })
    expect(diagLines()).toEqual([])
  })

  it('numbers items by position and prints nothing for an item that failed early', async () => {
    await makeItem('1')
    await makeItem('2')
    await makeItem('3')
    const inv: FakeItem = {
      accounts: [invAccount('inv')],
      products: ['investments'],
      holdings: { accounts: ['inv'], holdings: [], securities: [] },
    }
    const { client } = fakePlaid({
      [tokenFor('1')]: inv,
      [tokenFor('2')]: {
        accounts: [],
        accountsError: new FakePlaidError('INTERNAL_SERVER_ERROR'),
      },
      [tokenFor('3')]: { accounts: [chk], products: ['transactions'] },
    })
    await run(client, { only: 'investments' })
    expect(diagLines().map((l) => l.split(':')[0])).toEqual([
      'Investments item 1 of 3',
      'Investments item 1 of 3, account 1 of 1 (investment/brokerage)',
      'Investments item 3 of 3',
    ])
  })

  it('sends the lines to logDiagnostics when it is given', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: { accounts: [chk], products: ['transactions'] },
    })
    const seen: string[] = []
    await run(client, { logDiagnostics: (l) => seen.push(l) })
    expect(seen).toEqual([
      'Investments item 1 of 1: not requested (NOT_IN_PRODUCTS)',
    ])
    expect(diagLines()).toEqual([])
  })

  describe('error codes', () => {
    const failing = (code: string): FakeItem => ({
      accounts: [invAccount('inv')],
      products: ['investments'],
      holdings: new FakePlaidError(code),
    })

    it.each([
      'ADDITIONAL_CONSENT_REQUIRED',
      'INVALID_ACCESS_TOKEN',
      'ACCESS_NOT_GRANTED',
    ])('prints %s as failed and counts the item as affected', async (code) => {
      await makeItem('1')
      const { client } = fakePlaid({ [tokenFor('1')]: failing(code) })
      const summary = await run(client, { only: 'investments' })
      expect(diagLines()).toContain(
        `Investments item 1 of 1: holdings failed (${code})`,
      )
      expect(summary).toMatchObject({ failed: 1, investmentsAffected: 1 })
    })

    it.each([
      'PRODUCTS_NOT_SUPPORTED',
      'NO_INVESTMENT_ACCOUNTS',
      'PRODUCT_NOT_READY',
    ])('prints %s as skipped, never as affected', async (code) => {
      await makeItem('1')
      const { client } = fakePlaid({ [tokenFor('1')]: failing(code) })
      const summary = await run(client, { only: 'investments' })
      expect(diagLines()).toContain(
        `Investments item 1 of 1: holdings skipped (${code})`,
      )
      expect(summary).toMatchObject({ failed: 0, investmentsAffected: 0 })
    })

    it('an ordinary failure is printed but not affected', async () => {
      await makeItem('1')
      const { client } = fakePlaid({
        [tokenFor('1')]: failing('INTERNAL_SERVER_ERROR'),
      })
      const summary = await run(client, { only: 'investments' })
      expect(diagLines()).toContain(
        'Investments item 1 of 1: holdings failed (INTERNAL_SERVER_ERROR)',
      )
      expect(summary).toMatchObject({ failed: 1, investmentsAffected: 0 })
    })

    it('a trades failure prints its code and counts the item once', async () => {
      await makeItem('1')
      const { client } = fakePlaid({
        [tokenFor('1')]: {
          ...failing('ADDITIONAL_CONSENT_REQUIRED'),
          holdings: { accounts: ['inv'], holdings: [], securities: [] },
          trades: () => {
            throw new FakePlaidError('ADDITIONAL_CONSENT_REQUIRED')
          },
        },
      })
      const summary = await run(client, { only: 'investments' })
      expect(diagLines()).toContain(
        'Investments item 1 of 1: trades failed (ADDITIONAL_CONSENT_REQUIRED)',
      )
      expect(summary.investmentsAffected).toBe(1)
    })

    it('both calls failing still counts the item once', async () => {
      await makeItem('1')
      const { client } = fakePlaid({
        [tokenFor('1')]: {
          ...failing('ADDITIONAL_CONSENT_REQUIRED'),
          trades: () => {
            throw new FakePlaidError('ADDITIONAL_CONSENT_REQUIRED')
          },
        },
      })
      const summary = await run(client, { only: 'investments' })
      expect(summary.investmentsAffected).toBe(1)
      expect(diagLines()).toEqual([
        'Investments item 1 of 1: holdings failed (ADDITIONAL_CONSENT_REQUIRED)',
        'Investments item 1 of 1: trades failed (ADDITIONAL_CONSENT_REQUIRED)',
      ])
    })
  })

  describe('replacing stored rows with none', () => {
    const state: FakeHoldingsResult = {
      accounts: ['inv'],
      securities: [sec('a', TICKER), sec('b', `${TICKER}B`)],
      holdings: [holding('inv', 'a', 1), holding('inv', 'b', 2)],
    }
    const item = (): FakeItem => ({
      accounts: [invAccount('inv')],
      products: ['investments'],
      holdings: state,
    })

    it('says so, without changing what is stored', async () => {
      await makeItem('1')
      state.holdings = [holding('inv', 'a', 1), holding('inv', 'b', 2)]
      const { client } = fakePlaid({ [tokenFor('1')]: item() })
      await run(client, { only: 'investments' })
      expect(diagLines().join('\n')).not.toContain('replaced')
      expect(await holdingRows('inv')).toHaveLength(2)

      // Same day, and Plaid now returns nothing for the account.
      state.holdings = []
      output = []
      await run(client, { only: 'investments' })
      expect(diagLines()).toContain(
        'Investments item 1 of 1, account 1 of 1 (investment/brokerage): holdings returned 0, mapped 0, dropped 0; securities 0; trades returned 0, mapped 0, dropped 0; replaced 2 stored rows with 0',
      )
      // Behavior is unchanged: today's rows are gone.
      expect(await holdingRows('inv')).toHaveLength(0)

      // Nothing stored any more, so nothing to say.
      output = []
      await run(client, { only: 'investments' })
      expect(diagLines().join('\n')).not.toContain('replaced')
    })

    it('does not say it when some rows replace the old ones', async () => {
      await makeItem('1')
      state.holdings = [holding('inv', 'a', 1), holding('inv', 'b', 2)]
      const { client } = fakePlaid({ [tokenFor('1')]: item() })
      await run(client, { only: 'investments' })
      state.holdings = [holding('inv', 'a', 1)]
      output = []
      await run(client, { only: 'investments' })
      expect(diagLines().join('\n')).not.toContain('replaced')
      expect(await holdingRows('inv')).toHaveLength(1)
    })

    it('says "1 stored row" for one row', async () => {
      await makeItem('1')
      state.holdings = [holding('inv', 'a', 1)]
      const { client } = fakePlaid({ [tokenFor('1')]: item() })
      await run(client, { only: 'investments' })
      state.holdings = []
      output = []
      await run(client, { only: 'investments' })
      expect(diagLines().join('\n')).toContain('replaced 1 stored row with 0')
    })
  })

  it('prints only fixed words, numbers, positions, and Plaid enum labels', async () => {
    await makeItem('1')
    const { client } = fakePlaid({
      [tokenFor('1')]: {
        accounts: [chk, invAccount('inv')],
        products: ['investments'],
        holdings: {
          accounts: ['inv'],
          // A type that is not a Plaid enum value prints as "unknown".
          extraAccounts: [
            {
              id: `weird-${'x'.repeat(80)}`,
              type: 'Bad Type!',
              subtype: 'x y z',
            },
          ],
          securities: [sec('a', TICKER)],
          holdings: [
            holding('inv', 'a', 1),
            holding('inv', 'a', null),
            holding('ghost', 'a', 3),
          ],
        },
        trades: () => [trade('inv', 'one', null)],
      },
    })
    await run(client, { only: 'investments' })
    const grammar =
      /^Investments item \d+ of \d+(, account \d+ of \d+ \([a-z0-9 _-]+\/[a-z0-9 _-]+\))?: [A-Za-z0-9 ,;()_]+$/
    expect(diagLines().length).toBeGreaterThan(2)
    for (const line of diagLines()) expect(line).toMatch(grammar)
    const text = diagLines().join('\n')
    for (const secret of [
      instPrefix,
      'Fake',
      '0001',
      '0002',
      'weird',
      'Bad Type',
    ]) {
      expect(text).not.toContain(secret)
    }
  })
})
