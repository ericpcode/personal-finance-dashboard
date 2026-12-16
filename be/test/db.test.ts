import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Database } from '../src/db/client.js'
import { accounts, institutions, transactions } from '../src/db/schema.js'
import { setupTestDb } from './testDb.js'

let db: Database
let close: () => Promise<void>
const cleanup: Array<() => Promise<unknown>> = []

beforeAll(async () => {
  const testDb = await setupTestDb()
  db = testDb.db
  close = () => testDb.pool.end()
})

afterAll(async () => {
  for (const step of cleanup.reverse()) await step()
  await close?.()
})

describe('schema against the local test Postgres', () => {
  it('inserts and reads back an account and a transaction', async () => {
    const [institution] = await db
      .insert(institutions)
      .values({ name: 'Acme Test Bank', source: 'manual' })
      .returning()
    if (!institution) throw new Error('institution insert returned no row')
    cleanup.push(() =>
      db.delete(institutions).where(eq(institutions.id, institution.id)),
    )

    const [account] = await db
      .insert(accounts)
      .values({
        institutionId: institution.id,
        name: 'Acme Checking',
        type: 'checking',
        last4: '0000',
      })
      .returning()
    if (!account) throw new Error('account insert returned no row')
    cleanup.push(() => db.delete(accounts).where(eq(accounts.id, account.id)))

    const [inserted] = await db
      .insert(transactions)
      .values({
        accountId: account.id,
        date: '2026-01-15',
        amount: '-42.50',
        description: 'ACME LANDLORD',
        source: 'plaid',
        externalId: 'fake-plaid-txn-0001',
        flowType: 'expense',
      })
      .returning()
    if (!inserted) throw new Error('transaction insert returned no row')
    cleanup.push(() =>
      db.delete(transactions).where(eq(transactions.id, inserted.id)),
    )

    const readAccount = await db.query.accounts.findFirst({
      where: eq(accounts.id, account.id),
    })
    expect(readAccount).toMatchObject({
      name: 'Acme Checking',
      type: 'checking',
      last4: '0000',
      isActive: true,
    })

    const readTxn = await db.query.transactions.findFirst({
      where: eq(transactions.id, inserted.id),
    })
    // numeric comes back as an exact string, never a float.
    expect(readTxn).toMatchObject({
      accountId: account.id,
      date: '2026-01-15',
      amount: '-42.50',
      description: 'ACME LANDLORD',
      pending: false,
      flowType: 'expense',
      categoryId: null,
      categorySource: null,
    })
  })
})
