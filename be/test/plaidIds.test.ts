import { eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Database } from '../src/db/client.js'
import { accounts, institutions, plaidItems } from '../src/db/schema.js'
import { setupTestDb } from './testDb.js'

let db: Database
let close: () => Promise<void>
let institutionId: string
const accountIds: string[] = []
const plaidItemIds: string[] = []

// Unique per run so reruns against a long-lived test database don't collide.
const runId = crypto.randomUUID()

/** Postgres SQLSTATE for unique_violation, read from the driver error. */
function sqlState(error: unknown): unknown {
  const cause = (error as { cause?: { code?: unknown } }).cause
  return cause?.code ?? (error as { code?: unknown }).code
}

async function expectUniqueViolation(promise: Promise<unknown>) {
  const error: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error, 'expected the insert to be rejected').toBeDefined()
  expect(sqlState(error)).toBe('23505')
}

async function insertAccount(plaidAccountId: string | null) {
  const [row] = await db
    .insert(accounts)
    .values({
      institutionId,
      name: 'Acme Checking',
      type: 'checking',
      plaidAccountId,
    })
    .returning()
  if (!row) throw new Error('account insert returned no row')
  accountIds.push(row.id)
  return row
}

async function insertPlaidItem(plaidItemId: string) {
  const [row] = await db
    .insert(plaidItems)
    .values({
      institutionId,
      plaidItemId,
      accessTokenEncrypted: 'fake-encrypted-token',
    })
    .returning()
  if (!row) throw new Error('plaid item insert returned no row')
  plaidItemIds.push(row.id)
  return row
}

beforeAll(async () => {
  const testDb = await setupTestDb()
  db = testDb.db
  close = () => testDb.pool.end()

  const [institution] = await db
    .insert(institutions)
    .values({ name: 'Acme Sandbox Bank', source: 'plaid' })
    .returning()
  if (!institution) throw new Error('institution insert returned no row')
  institutionId = institution.id
})

afterAll(async () => {
  if (db) {
    if (accountIds.length > 0) {
      await db.delete(accounts).where(inArray(accounts.id, accountIds))
    }
    if (plaidItemIds.length > 0) {
      await db.delete(plaidItems).where(inArray(plaidItems.id, plaidItemIds))
    }
    if (institutionId) {
      await db.delete(institutions).where(eq(institutions.id, institutionId))
    }
  }
  await close?.()
})

describe('Plaid ID columns', () => {
  it('rejects a duplicate plaid_account_id', async () => {
    const plaidAccountId = `fake-plaid-account-${runId}`
    await insertAccount(plaidAccountId)
    await expectUniqueViolation(insertAccount(plaidAccountId))
  })

  it('allows a null plaid_account_id on multiple accounts', async () => {
    const first = await insertAccount(null)
    const second = await insertAccount(null)
    expect(first.plaidAccountId).toBeNull()
    expect(second.plaidAccountId).toBeNull()
  })

  it('rejects a duplicate plaid_item_id', async () => {
    const plaidItemId = `fake-plaid-item-${runId}`
    await insertPlaidItem(plaidItemId)
    await expectUniqueViolation(insertPlaidItem(plaidItemId))
  })
})
