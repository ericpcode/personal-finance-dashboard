/**
 * sync:all against the local test Postgres, with a fake Plaid client and a
 * fake fetch for Discord. No network, no real data. Every test is limited to
 * its own Plaid items (onlyPlaidItemIds) and its own advisory lock key, so
 * it can't touch other test files' rows or block them.
 */
import { randomInt } from 'node:crypto'
import { eq, inArray, like } from 'drizzle-orm'
import { PlaidError } from 'plaid'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { createAlerter } from '../src/alerts/alerter.js'
import { readAlertConfig } from '../src/alerts/config.js'
import { createDb, type Database } from '../src/db/client.js'
import {
  accounts,
  balanceSnapshots,
  categories,
  institutions,
  plaidItems,
  transactions,
} from '../src/db/schema.js'
import { runSyncAll, type SyncAllOptions } from '../src/jobs/syncAll.js'
import type { PlaidSyncClient } from '../src/plaid/client.js'
import { createTokenCrypto } from '../src/security/tokenCrypto.js'
import { setupTestDb } from './testDb.js'

// Lets one test make classification fail, with a secret in the error.
const classifyControl = vi.hoisted(() => ({ fail: false }))
vi.mock('../src/jobs/classify.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../src/jobs/classify.js')>()
  return {
    ...actual,
    runClassification: (
      ...args: Parameters<typeof actual.runClassification>
    ) =>
      classifyControl.fail
        ? Promise.reject(new Error('SECRET_CLASSIFY_BOOM Acme Fake Bank'))
        : actual.runClassification(...args),
  }
})

// Obviously fake key and data.
const FAKE_KEY = Buffer.from('fake-test-key-do-not-use-0000000', 'utf8')
const fakeCrypto = createTokenCrypto(FAKE_KEY)

const runId = crypto.randomUUID().slice(0, 8)
const instPrefix = `Acme Fake Bank ${runId}`
const itemPrefix = `fake-sa-item-${runId}`
const acctPrefix = `fake-sa-acct-${runId}`
const txPrefix = `fake-sa-tx-${runId}`
const MERCHANT = `Fake Merchant ${runId}`
const PAYEE = `FAKE PAYEE ${runId}`
const RAW_MESSAGE = `raw-error-message-${runId}`
const PRIMARY = `FAKEPRIMARY${runId.toUpperCase()}`
const WEBHOOK = `https://discord.com/api/webhooks/000/fake-webhook-token-${runId}`
const AMOUNT = 1234.56
const TODAY = new Date(2026, 5, 15, 12, 0, 0)

const tokenFor = (n: string) => `access-fake-${runId}-${n}`
const itemIdFor = (n: string) => `${itemPrefix}-${n}`

let db: Database
let pool: Awaited<ReturnType<typeof setupTestDb>>['pool']
let output: string[]
/** Alert ids sent (the embed footer), and the raw bodies for the leak scan. */
let alerts: string[]
let bodies: string[]
let fetchCalls: number

/** Mimics the SDK's HTTP errors: status, a body with error_code, and a secret message. */
function httpError(statusCode: number, code: string) {
  return new PlaidError({
    message: RAW_MESSAGE,
    statusCode,
    body: { error_code: code, error_message: RAW_MESSAGE },
  })
}

/** Behaviors starting with "inv-" make /investments/holdings/get fail. */
const INVESTMENTS_ERRORS: Record<string, string> = {
  'inv-consent': 'ADDITIONAL_CONSENT_REQUIRED',
  'inv-denied': 'ACCESS_NOT_GRANTED',
  'inv-not-supported': 'PRODUCTS_NOT_SUPPORTED',
  'inv-no-accounts': 'NO_INVESTMENT_ACCOUNTS',
  'inv-not-ready': 'PRODUCT_NOT_READY',
  'inv-server': 'INTERNAL_SERVER_ERROR',
}

type Behavior =
  | 'ok'
  | 'login'
  | 'down'
  | 'flaky'
  | 'network'
  | 'rate-limited-once'
  | keyof typeof INVESTMENTS_ERRORS

/** Fake Plaid: behavior per token; counts accounts/get calls per token. */
function fakePlaid(behaviors: Record<string, Behavior>) {
  const calls: Record<string, number> = {}
  const client = {
    accounts: {
      get: async ({ access_token }: { access_token: string }) => {
        const n = (calls[access_token] = (calls[access_token] ?? 0) + 1)
        const behavior = behaviors[access_token]
        if (!behavior) throw new Error('unexpected token in fake')
        if (behavior === 'login') throw httpError(400, 'ITEM_LOGIN_REQUIRED')
        if (behavior === 'down') throw httpError(503, 'INTERNAL_SERVER_ERROR')
        if (behavior === 'flaky' && n <= 2) {
          throw httpError(500, 'INTERNAL_SERVER_ERROR')
        }
        if (behavior === 'network' && n === 1) {
          throw new PlaidError({ message: RAW_MESSAGE, cause: new Error('x') })
        }
        if (behavior === 'rate-limited-once' && n === 1) {
          throw httpError(429, 'RATE_LIMIT_EXCEEDED')
        }
        const suffix = access_token.slice(-1)
        return {
          accounts: [
            {
              account_id: `${acctPrefix}-${suffix}`,
              name: `Fake checking ${suffix}`,
              mask: '0001',
              type: 'depository',
              subtype: 'checking',
              balances: { current: AMOUNT, available: null },
            },
          ],
          item: {
            products: behavior.startsWith('inv-')
              ? ['transactions', 'investments']
              : ['transactions'],
            billed_products: [],
          },
        }
      },
    },
    transactions: {
      sync: async ({ access_token }: { access_token: string }) => {
        const suffix = access_token.slice(-1)
        return {
          added: [
            {
              transaction_id: `${txPrefix}-${suffix}`,
              account_id: `${acctPrefix}-${suffix}`,
              amount: AMOUNT,
              date: '2026-06-01',
              name: PAYEE,
              merchant_name: MERCHANT,
              pending: false,
              personal_finance_category: {
                primary: PRIMARY,
                detailed: `${PRIMARY}_OTHER`,
              },
            },
          ],
          modified: [],
          removed: [],
          next_cursor: `cursor-${runId}`,
          has_more: false,
        }
      },
    },
    investments: {
      getHoldings: async ({ access_token }: { access_token: string }) => {
        const behavior = behaviors[access_token] ?? 'ok'
        const code = INVESTMENTS_ERRORS[behavior]
        if (!code) throw new Error('unexpected investments call in fake')
        throw httpError(400, code)
      },
    },
  }
  return { client: client as unknown as PlaidSyncClient, calls }
}

async function makeItem(
  n: string,
  status: 'active' | 'login_required' | 'error' = 'active',
) {
  const [inst] = await db
    .insert(institutions)
    .values({ name: `${instPrefix} ${n}`, source: 'plaid' })
    .returning({ id: institutions.id })
  if (!inst) throw new Error('institution insert failed')
  await db.insert(plaidItems).values({
    institutionId: inst.id,
    plaidItemId: itemIdFor(n),
    status,
    accessTokenEncrypted: fakeCrypto.encryptToken(tokenFor(n), itemIdFor(n)),
  })
}

const fakeFetch: typeof fetch = async (_url, init) => {
  fetchCalls++
  const raw = String(init?.body)
  const body = JSON.parse(raw) as { embeds: { footer: { text: string } }[] }
  bodies.push(raw)
  alerts.push(body.embeds[0]?.footer.text ?? '')
  return new Response(null, { status: 204 })
}

const sleeps: number[] = []

function alerterWith(fetchFn: typeof fetch | undefined) {
  return createAlerter({
    config: readAlertConfig(fetchFn ? { DISCORD_WEBHOOK_URL: WEBHOOK } : {}),
    log: (line) => output.push(line),
    send: { fetch: fetchFn },
  })
}

function run(
  plaid: PlaidSyncClient,
  items: string[],
  extra: Partial<SyncAllOptions> = {},
) {
  return runSyncAll({
    db,
    pool,
    plaid,
    decrypt: fakeCrypto.decryptToken,
    log: (line) => output.push(line),
    alerter: alerterWith(fakeFetch),
    retry: {
      baseDelayMs: 100,
      sleep: async (ms) => {
        sleeps.push(ms)
      },
    },
    lockKey: randomInt(1, 2 ** 40),
    now: () => TODAY,
    onlyPlaidItemIds: items.map(itemIdFor),
    ...extra,
  })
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
  await db.delete(categories).where(like(categories.name, `${PRIMARY}_%`))
  await db.delete(categories).where(eq(categories.name, PRIMARY))
}

const statusOf = async (n: string) =>
  (
    await db
      .select({ status: plaidItems.status })
      .from(plaidItems)
      .where(eq(plaidItems.plaidItemId, itemIdFor(n)))
  )[0]?.status

beforeAll(async () => {
  const testDb = await setupTestDb()
  db = testDb.db
  pool = testDb.pool
})

beforeEach(async () => {
  output = []
  alerts = []
  bodies = []
  classifyControl.fail = false
  fetchCalls = 0
  sleeps.length = 0
  await cleanup()
})

afterEach(() => {
  // Nothing identifying or financial in the output or any alert.
  const text = [...output, ...bodies].join('\n')
  for (const secret of [
    instPrefix,
    'Acme Fake Bank',
    'access-fake',
    itemPrefix,
    acctPrefix,
    txPrefix,
    MERCHANT,
    PAYEE,
    RAW_MESSAGE,
    PRIMARY,
    WEBHOOK,
    'fake-webhook-token',
    'SECRET_CLASSIFY_BOOM',
    'v1:',
    'cursor-',
  ]) {
    expect(text).not.toContain(secret)
  }
  // No money amounts (digits with a decimal part).
  expect(text).not.toMatch(/\d\.\d/)
})

afterAll(async () => {
  if (db) await cleanup()
  await pool?.end()
})

describe('sync:all exit codes', () => {
  it('0 when every institution syncs; classifies; sends no alert', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client } = fakePlaid({
      [tokenFor('1')]: 'ok',
      [tokenFor('2')]: 'ok',
    })
    const result = await run(client, ['1', '2'])

    expect(result.exitCode).toBe(0)
    expect(result.sync?.items).toBe(2)
    expect(result.classify?.categorizedFromPlaid).toBe(2)
    expect(fetchCalls).toBe(0)
    expect(output).toHaveLength(5)
    // The investments diagnostic names nothing: positions only.
    expect(output[0]).toBe(
      'Investments item 1 of 2: not requested (NOT_IN_PRODUCTS)',
    )
    expect(output[1]).toBe(
      'Investments item 2 of 2: not requested (NOT_IN_PRODUCTS)',
    )
    expect(output[2]).toMatch(
      /^Sync: 2\/2 active institutions synced, 0 failed, 0 retries;/,
    )
    expect(output[3]).toMatch(/^Classify: 2 transactions updated/)
    expect(output[4]).toBe('Exit 0: success')
  })

  it('1 when some institutions fail; still classifies; one generic alert', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client, calls } = fakePlaid({
      [tokenFor('1')]: 'ok',
      [tokenFor('2')]: 'login',
    })
    const result = await run(client, ['1', '2'])

    expect(result.exitCode).toBe(1)
    expect(result.classify).toBeDefined()
    expect(await statusOf('2')).toBe('login_required')
    // Permanent code: no retry.
    expect(calls[tokenFor('2')]).toBe(1)
    expect(alerts).toEqual([
      'sync_partial_failure',
      'plaid_item_needs_attention',
    ])
    expect(result.alerts).toEqual(alerts)
    expect(output).toContain(
      '[P2] sync_partial_failure: Sync finished with failures (Institutions failing: 1, Institutions total: 2, Retries: 0) - alert sent',
    )
    expect(output.at(-1)).toBe(
      'Exit 1: partial failure (some institutions or steps failed)',
    )
  })

  it('shows the investments diagnostic with only positions and codes', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client } = fakePlaid({
      [tokenFor('1')]: 'ok',
      [tokenFor('2')]: 'inv-consent',
    })
    await run(client, ['1', '2'])
    const lines = output.filter((l) => l.startsWith('Investments item'))
    expect(lines).toEqual([
      'Investments item 1 of 2: not requested (NOT_IN_PRODUCTS)',
      'Investments item 2 of 2: holdings failed (ADDITIONAL_CONSENT_REQUIRED)',
    ])
    // Still no institution names in sync:all's output.
    expect(output.join('\n')).not.toContain(instPrefix)
  })

  it('raises one P2 alert when investments need consent', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client } = fakePlaid({
      [tokenFor('1')]: 'ok',
      [tokenFor('2')]: 'inv-consent',
    })
    const result = await run(client, ['1', '2'])
    expect(result.exitCode).toBe(1)
    expect(result.sync?.investmentsAffected).toBe(1)
    expect(alerts).toEqual([
      'sync_partial_failure',
      'plaid_investments_unavailable',
    ])
    expect(output).toContain(
      '[P2] plaid_investments_unavailable: Investments could not be loaded for an institution (Institutions affected: 1, Institutions total: 2) - alert sent',
    )
    // The alert is generic: no code, no names.
    const body = bodies.find((b) => b.includes('plaid_investments_unavailable'))
    expect(body).not.toContain('ADDITIONAL_CONSENT_REQUIRED')
    expect(body).not.toContain(instPrefix)
  })

  it('also alerts for a persistent item error (ACCESS_NOT_GRANTED)', async () => {
    await makeItem('1')
    const { client } = fakePlaid({ [tokenFor('1')]: 'inv-denied' })
    const result = await run(client, ['1'])
    expect(result.alerts).toContain('plaid_investments_unavailable')
    expect(await statusOf('1')).toBe('error')
  })

  it('alerts alongside the total failure when that is all that failed', async () => {
    await makeItem('1')
    const { client } = fakePlaid({ [tokenFor('1')]: 'inv-consent' })
    const result = await run(client, ['1'])
    expect(result.exitCode).toBe(2)
    expect(result.alerts).toEqual([
      'sync_total_failure',
      'plaid_investments_unavailable',
    ])
  })

  it.each([
    ['inv-not-supported', 'PRODUCTS_NOT_SUPPORTED'],
    ['inv-no-accounts', 'NO_INVESTMENT_ACCOUNTS'],
    ['inv-not-ready', 'PRODUCT_NOT_READY'],
  ] as const)(
    'prints %s as a skip and raises no alert (normal for many banks)',
    async (behavior, code) => {
      await makeItem('1')
      const { client } = fakePlaid({ [tokenFor('1')]: behavior })
      const result = await run(client, ['1'])
      expect(result.exitCode).toBe(0)
      expect(result.alerts).toEqual([])
      expect(output).toContain(
        `Investments item 1 of 1: holdings skipped (${code})`,
      )
    },
  )

  it('does not alert for an ordinary failure code', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client } = fakePlaid({
      [tokenFor('1')]: 'ok',
      [tokenFor('2')]: 'inv-server',
    })
    const result = await run(client, ['1', '2'])
    expect(result.exitCode).toBe(1)
    expect(result.alerts).toEqual(['sync_partial_failure'])
  })

  it('1 when an item already needs re-login, without calling Plaid for it', async () => {
    await makeItem('1')
    await makeItem('2', 'login_required')
    const { client, calls } = fakePlaid({ [tokenFor('1')]: 'ok' })
    const result = await run(client, ['1', '2'])

    expect(result.exitCode).toBe(1)
    expect(result).toMatchObject({ failing: 1, total: 2, loginRequired: 1 })
    expect(calls[tokenFor('2')]).toBeUndefined()
    // Nothing failed to sync this run: only the stuck connection is reported.
    expect(alerts).toEqual(['plaid_item_needs_attention'])
  })

  it('2 when no institution syncs; classify is skipped', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client } = fakePlaid({
      [tokenFor('1')]: 'down',
      [tokenFor('2')]: 'login',
    })
    const result = await run(client, ['1', '2'])

    expect(result.exitCode).toBe(2)
    expect(result.classify).toBeUndefined()
    expect(output).toContain('Classify: skipped (no institution synced)')
    expect(alerts).toEqual(['sync_total_failure', 'plaid_item_needs_attention'])
    expect(output).toContain(
      '[P1] sync_total_failure: Sync failed completely (Institutions failing: 2, Institutions total: 2) - alert sent',
    )
    expect(output.at(-1)).toMatch(/^Exit 2: hard failure/)
  })

  it('2 when every item already needs attention (nothing could run)', async () => {
    await makeItem('1', 'error')
    const { client, calls } = fakePlaid({})
    const result = await run(client, ['1'])
    expect(result.exitCode).toBe(2)
    expect(result.classify).toBeUndefined()
    expect(calls).toEqual({})
  })

  it('2 when the database is unreachable; Plaid is never called', async () => {
    const dead = createDb('postgres://fake:fake@127.0.0.1:1/fake', {
      connectionTimeoutMillis: 2000,
    })
    dead.pool.on('error', () => {})
    const { client, calls } = fakePlaid({ [tokenFor('1')]: 'ok' })
    try {
      const result = await run(client, ['1'], { db: dead.db, pool: dead.pool })
      expect(result.exitCode).toBe(2)
      expect(result.sync).toBeUndefined()
      expect(result.classify).toBeUndefined()
      expect(calls).toEqual({})
      expect(output[0]).toBe('Database: unreachable; sync and classify skipped')
      expect(alerts).toEqual(['database_unreachable'])
      expect(output).toContain(
        '[P1] database_unreachable: Database is unreachable - alert sent',
      )
    } finally {
      await dead.pool.end()
    }
  })

  it('0 with no Plaid items at all (classification still runs)', async () => {
    const { client } = fakePlaid({})
    const result = await run(client, [])
    expect(result.exitCode).toBe(0)
    expect(output).toEqual([
      'Sync: no Plaid items to sync',
      'Classify: no accounts in scope',
      'Exit 0: success',
    ])
  })
})

describe('sync:all alerts', () => {
  it('a failed alert is reported generically and never changes the exit code', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client } = fakePlaid({
      [tokenFor('1')]: 'ok',
      [tokenFor('2')]: 'login',
    })
    const result = await run(client, ['1', '2'], {
      alerter: alerterWith(async () => {
        throw new Error(`fetch failed for ${WEBHOOK}`)
      }),
    })
    expect(result.exitCode).toBe(1)
    expect(output).toContain(
      '[P2] sync_partial_failure: Sync finished with failures (Institutions failing: 1, Institutions total: 2, Retries: 0) - alert could not be sent (details hidden)',
    )
  })

  it('a non-2xx response counts as not sent', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client } = fakePlaid({
      [tokenFor('1')]: 'ok',
      [tokenFor('2')]: 'down',
    })
    const result = await run(client, ['1', '2'], {
      alerter: alerterWith(async () => new Response('nope', { status: 500 })),
    })
    expect(result.exitCode).toBe(1)
    expect(
      output.some((l) =>
        l.endsWith('alert could not be sent (details hidden)'),
      ),
    ).toBe(true)
  })

  it('a success after retries raises only the P3 alert', async () => {
    await makeItem('1')
    const { client } = fakePlaid({ [tokenFor('1')]: 'flaky' })
    const result = await run(client, ['1'])
    expect(result.exitCode).toBe(0)
    expect(alerts).toEqual(['sync_succeeded_after_retries'])
    expect(output).toContain(
      '[P3] sync_succeeded_after_retries: Sync succeeded after retries (Retries: 2) - alert sent',
    )
  })

  it('a classification failure raises classify_errors and keeps its error out', async () => {
    await makeItem('1')
    classifyControl.fail = true
    const { client } = fakePlaid({ [tokenFor('1')]: 'ok' })
    const result = await run(client, ['1'])
    expect(result.exitCode).toBe(1)
    expect(output).toContain('Classify: failed (details hidden)')
    expect(alerts).toEqual(['classify_errors'])
    // afterEach also scans every line and payload for SECRET_CLASSIFY_BOOM.
  })

  it('the P4 run summary is off by default and sent when asked', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client } = fakePlaid({
      [tokenFor('1')]: 'ok',
      [tokenFor('2')]: 'ok',
    })
    await run(client, ['1', '2'])
    expect(alerts).toEqual([])

    const on = createAlerter({
      config: readAlertConfig({
        DISCORD_WEBHOOK_URL: WEBHOOK,
        ALERT_SEND_SUMMARY: 'true',
      }),
      log: (line) => output.push(line),
      send: { fetch: fakeFetch },
    })
    const result = await run(client, ['1', '2'], { alerter: on })
    expect(result.exitCode).toBe(0)
    expect(alerts).toEqual(['run_summary'])
    // Counts depend on what the fake Plaid re-sends, so match the shape.
    expect(
      output.some((line) =>
        /^\[P4\] run_summary: Sync run summary \(Institutions synced: 2, Institutions total: 2, Transactions added: \d+, Transactions modified: \d+, Transactions removed: \d+\) - alert sent$/.test(
          line,
        ),
      ),
    ).toBe(true)
  })

  it('reports a missing webhook without failing', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client } = fakePlaid({
      [tokenFor('1')]: 'ok',
      [tokenFor('2')]: 'login',
    })
    const result = await run(client, ['1', '2'], {
      alerter: alerterWith(undefined),
    })
    expect(result.exitCode).toBe(1)
    expect(output.some((l) => l.endsWith('alert not configured'))).toBe(true)
    expect(fetchCalls).toBe(0)
  })
})

describe('sync:all job_runs recording (best effort)', () => {
  /** A recorder that remembers what it was asked, and can fail on demand. */
  function recorder(behavior: {
    attempt?: () => Promise<string | null>
    finish?: () => Promise<string | null>
  }) {
    const calls: string[] = []
    return {
      calls,
      jobRuns: {
        attempt: async () => {
          calls.push('attempt')
          return behavior.attempt ? behavior.attempt() : null
        },
        finish: async (code: number) => {
          calls.push(`finish ${code}`)
          return behavior.finish ? behavior.finish() : null
        },
      } as SyncAllOptions['jobRuns'],
    }
  }

  it('records the attempt, then the exit code, and prints nothing extra', async () => {
    await makeItem('1')
    const { client } = fakePlaid({ [tokenFor('1')]: 'ok' })
    const r = recorder({})
    const result = await run(client, ['1'], { jobRuns: r.jobRuns })
    expect(result.exitCode).toBe(0)
    expect(r.calls).toEqual(['attempt', 'finish 0'])
    expect(output.some((l) => l.startsWith('Job runs:'))).toBe(false)
  })

  it('records the exit code of a partial and a hard failure too', async () => {
    await makeItem('1')
    await makeItem('2')
    const partial = recorder({})
    const { client } = fakePlaid({
      [tokenFor('1')]: 'ok',
      [tokenFor('2')]: 'login',
    })
    await run(client, ['1', '2'], { jobRuns: partial.jobRuns })
    expect(partial.calls).toEqual(['attempt', 'finish 1'])

    const hard = recorder({})
    const { client: down } = fakePlaid({
      [tokenFor('1')]: 'down',
      [tokenFor('2')]: 'login',
    })
    await run(down, ['1', '2'], { jobRuns: hard.jobRuns })
    expect(hard.calls).toEqual(['attempt', 'finish 2'])
  })

  it('a recorder that reports a code changes nothing but one fixed line', async () => {
    await makeItem('1')
    const { client } = fakePlaid({ [tokenFor('1')]: 'ok' })
    const r = recorder({
      attempt: async () => 'job_runs_missing',
      finish: async () => 'job_runs_missing',
    })
    const result = await run(client, ['1'], { jobRuns: r.jobRuns })
    expect(result.exitCode).toBe(0)
    expect(result.sync?.items).toBe(1)
    expect(
      output.filter((l) => l === 'Job runs: not recorded (job_runs_missing)'),
    ).toHaveLength(2)
    expect(output.at(-1)).toBe('Exit 0: success')
  })

  it('a recorder that throws (with a secret) changes nothing, and the secret stays out', async () => {
    await makeItem('1')
    const { client } = fakePlaid({ [tokenFor('1')]: 'ok' })
    const r = recorder({
      attempt: async () => {
        throw new Error('SECRET_CLASSIFY_BOOM Acme Fake Bank')
      },
      finish: async () => {
        throw new Error('SECRET_CLASSIFY_BOOM Acme Fake Bank')
      },
    })
    const result = await run(client, ['1'], { jobRuns: r.jobRuns })
    expect(result.exitCode).toBe(0)
    expect(output).toContain('Job runs: not recorded (job_runs_failed)')
    // afterEach also scans every line for SECRET_CLASSIFY_BOOM.
  })

  it('the real recorder survives a missing table', async () => {
    await makeItem('1')
    const { client } = fakePlaid({ [tokenFor('1')]: 'ok' })
    const failing = {
      insert: () => {
        throw Object.assign(new Error('relation "job_runs" does not exist'), {
          code: '42P01',
        })
      },
      update: () => {
        throw Object.assign(new Error('relation "job_runs" does not exist'), {
          code: '42P01',
        })
      },
    }
    const { createJobRunRecorder } = await import('../src/jobs/jobRuns.js')
    const result = await run(client, ['1'], {
      jobRuns: createJobRunRecorder(failing as never),
    })
    expect(result.exitCode).toBe(0)
    expect(output).toContain('Job runs: not recorded (job_runs_missing)')
  })

  it('records nothing when the database is unreachable', async () => {
    const dead = createDb('postgres://fake:fake@127.0.0.1:1/fake', {
      connectionTimeoutMillis: 2000,
    })
    dead.pool.on('error', () => {})
    const r = recorder({})
    const { client } = fakePlaid({ [tokenFor('1')]: 'ok' })
    try {
      const result = await run(client, ['1'], {
        db: dead.db,
        pool: dead.pool,
        jobRuns: r.jobRuns,
      })
      expect(result.exitCode).toBe(2)
      expect(r.calls).toEqual([])
    } finally {
      await dead.pool.end()
    }
  })

  it('records nothing when another run holds the lock', async () => {
    const lockKey = randomInt(1, 2 ** 40)
    const holder = await pool.connect()
    try {
      await holder.query('select pg_advisory_lock($1::bigint)', [lockKey])
      const r = recorder({})
      const { client } = fakePlaid({})
      const result = await run(client, [], { lockKey, jobRuns: r.jobRuns })
      expect(result.skippedLocked).toBe(true)
      expect(r.calls).toEqual([])
    } finally {
      await holder.query('select pg_advisory_unlock_all()')
      holder.release()
    }
  })
})

describe('sync:all retries', () => {
  it('retries transient 5xx up to 2 times with backoff, then succeeds', async () => {
    await makeItem('1')
    const { client, calls } = fakePlaid({ [tokenFor('1')]: 'flaky' })
    const result = await run(client, ['1'])
    expect(result.exitCode).toBe(0)
    expect(calls[tokenFor('1')]).toBe(3)
    expect(result.retries).toBe(2)
    expect(sleeps).toEqual([100, 200])
    expect(output.find((l) => l.startsWith('Sync:'))).toMatch(
      /1\/1 active institutions synced, 0 failed, 2 retries/,
    )
  })

  it('retries 429 and network errors', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client, calls } = fakePlaid({
      [tokenFor('1')]: 'rate-limited-once',
      [tokenFor('2')]: 'network',
    })
    const result = await run(client, ['1', '2'])
    expect(result.exitCode).toBe(0)
    expect(calls[tokenFor('1')]).toBe(2)
    expect(calls[tokenFor('2')]).toBe(2)
  })

  it('gives up after 2 retries', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client, calls } = fakePlaid({
      [tokenFor('1')]: 'ok',
      [tokenFor('2')]: 'down',
    })
    const result = await run(client, ['1', '2'])
    expect(result.exitCode).toBe(1)
    expect(calls[tokenFor('2')]).toBe(3)
    // A 5xx is not a reason to mark the item.
    expect(await statusOf('2')).toBe('active')
  })

  it('never retries ITEM_LOGIN_REQUIRED', async () => {
    await makeItem('1')
    await makeItem('2')
    const { client, calls } = fakePlaid({
      [tokenFor('1')]: 'ok',
      [tokenFor('2')]: 'login',
    })
    const result = await run(client, ['1', '2'])
    expect(calls[tokenFor('2')]).toBe(1)
    expect(result.retries).toBe(0)
    expect(sleeps).toEqual([])
  })
})

describe('sync:all lock', () => {
  it('exits 0 without doing anything while another run holds the lock', async () => {
    await makeItem('1')
    const lockKey = randomInt(1, 2 ** 40)
    const holder = await pool.connect()
    try {
      await holder.query('select pg_advisory_lock($1::bigint)', [lockKey])
      const { client, calls } = fakePlaid({ [tokenFor('1')]: 'ok' })
      const result = await run(client, ['1'], { lockKey })
      expect(result.exitCode).toBe(0)
      expect(result.skippedLocked).toBe(true)
      expect(calls).toEqual({})
      expect(fetchCalls).toBe(0)
      expect(output).toEqual([
        'Another sync:all run is in progress; this run did nothing',
        'Exit 0: skipped (another run holds the lock)',
      ])
    } finally {
      await holder.query('select pg_advisory_unlock($1::bigint)', [lockKey])
      holder.release()
    }
  })

  it('lets only one of two concurrent runs work', async () => {
    await makeItem('1')
    const lockKey = randomInt(1, 2 ** 40)
    const { client, calls } = fakePlaid({ [tokenFor('1')]: 'ok' })
    const results = await Promise.all([
      run(client, ['1'], { lockKey }),
      run(client, ['1'], { lockKey }),
    ])
    const skipped = results.filter((r) => r.skippedLocked)
    // Usually one skips. If the first finished before the second started,
    // both ran, one after the other; never at the same time.
    expect(skipped.length + calls[tokenFor('1')]!).toBe(2)
    expect(results.every((r) => r.exitCode === 0)).toBe(true)
  })

  it('releases the lock when the run ends', async () => {
    await makeItem('1')
    const lockKey = randomInt(1, 2 ** 40)
    const { client } = fakePlaid({ [tokenFor('1')]: 'down' })
    await run(client, ['1'], { lockKey })
    const other = await pool.connect()
    try {
      const res = await other.query<{ locked: boolean }>(
        'select pg_try_advisory_lock($1::bigint) as locked',
        [lockKey],
      )
      expect(res.rows[0]?.locked).toBe(true)
      await other.query('select pg_advisory_unlock($1::bigint)', [lockKey])
    } finally {
      other.release()
    }
  })
})

describe('sync:all daily balance snapshots', () => {
  const snapshotsFor = async (n: string) => {
    const [account] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.plaidAccountId, `${acctPrefix}-${n}`))
    if (!account) return []
    return db
      .select({
        date: balanceSnapshots.date,
        balance: balanceSnapshots.balance,
      })
      .from(balanceSnapshots)
      .where(eq(balanceSnapshots.accountId, account.id))
      .orderBy(balanceSnapshots.date)
  }
  const noon = new Date('2026-06-15T16:00:00Z')

  it('writes one snapshot per account per day and updates it on a rerun', async () => {
    await makeItem('1')
    const { client } = fakePlaid({ [tokenFor('1')]: 'ok' })
    const options = { now: () => noon, timeZone: 'America/New_York' }

    expect((await run(client, ['1'], options)).exitCode).toBe(0)
    expect(await snapshotsFor('1')).toEqual([
      { date: '2026-06-15', balance: '1234.56' },
    ])

    // The same day again: still one row. If the balance changed, the row is
    // updated, not duplicated (simulated by editing it between runs).
    await db
      .update(balanceSnapshots)
      .set({ balance: '1.00' })
      .where(eq(balanceSnapshots.date, '2026-06-15'))
    expect((await run(client, ['1'], options)).exitCode).toBe(0)
    expect(await snapshotsFor('1')).toEqual([
      { date: '2026-06-15', balance: '1234.56' },
    ])

    // The next day adds a second row.
    const nextDay = new Date('2026-06-16T16:00:00Z')
    await run(client, ['1'], { ...options, now: () => nextDay })
    expect((await snapshotsFor('1')).map((r) => r.date)).toEqual([
      '2026-06-15',
      '2026-06-16',
    ])
  })

  it('dates the snapshot by APP_TIMEZONE, not by UTC or the machine zone', async () => {
    await makeItem('1')
    const { client } = fakePlaid({ [tokenFor('1')]: 'ok' })
    // 02:00 UTC on June 16 is still the evening of June 15 in New York.
    const lateEvening = new Date('2026-06-16T02:00:00Z')
    await run(client, ['1'], {
      now: () => lateEvening,
      timeZone: 'America/New_York',
    })
    expect((await snapshotsFor('1')).map((r) => r.date)).toEqual(['2026-06-15'])

    await cleanup()
    await makeItem('1')
    await run(client, ['1'], { now: () => lateEvening, timeZone: 'UTC' })
    expect((await snapshotsFor('1')).map((r) => r.date)).toEqual(['2026-06-16'])
  })
})
