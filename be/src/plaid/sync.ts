/**
 * Plaid sync: accounts, daily balance snapshots, and transactions for every
 * active plaid_items row. Investments are a separate, later step.
 *
 * Inputs (plaid client, database, decrypt) are passed in so tests can supply
 * fakes. See docs/ARCHITECTURE.md ("Plaid sync").
 *
 * OUTPUT RULE: `log` receives only an institution name, counts, and a Plaid
 * error_code. Never tokens, ids, amounts, merchant names, or an error's
 * message (axios/SDK errors can carry request headers and secrets).
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import {
  accounts,
  balanceSnapshots,
  institutions,
  plaidItems,
  transactions,
} from '../db/schema.js'
import type { PlaidSyncClient } from './client.js'
import {
  balanceAmount,
  lastFour,
  mapAccountType,
  mapTransaction,
  type MappedTransaction,
} from './mapping.js'

export interface SyncOptions {
  plaid: PlaidSyncClient
  db: Database
  /** decryptToken from security/tokenCrypto.ts (aad = plaid_item_id). */
  decrypt: (payload: string, aad: string) => string
  /** Sync one institution (by name, case-insensitive). */
  onlyInstitution?: string
  /** Restrict to these Plaid item IDs (tests use this to stay isolated). */
  onlyPlaidItemIds?: string[]
  /** Clock, for tests. Used for the balance snapshot date. */
  now?: () => Date
  /** Receives safe output lines only. */
  log: (line: string) => void
}

export interface ItemCounts {
  accounts: number
  added: number
  modified: number
  removed: number
}

export interface SyncSummary extends ItemCounts {
  items: number
  failed: number
}

/** An error whose message holds no secrets, safe for the CLI to print. */
export class PlaidSyncError extends Error {}

/** Thrown for our own failures, so the reported code is a fixed string. */
class LocalSyncError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

const MUTATION = 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'
const MAX_MUTATION_RESTARTS = 3
const PAGE_SIZE = 500
const BATCH_SIZE = 500

/** Errors that mean the item is unusable until the owner intervenes. */
const ERROR_STATUS_CODES = new Set([
  'INVALID_ACCESS_TOKEN',
  'ITEM_NOT_FOUND',
  'ACCESS_NOT_GRANTED',
  'NO_ACCOUNTS',
  'USER_PERMISSION_REVOKED',
])

/**
 * Safe code for any thrown value. Reads only body.error_code (shape-checked),
 * never message, config, or response.
 */
export function errorCode(error: unknown): string {
  if (error instanceof LocalSyncError) return error.code
  if (error && typeof error === 'object') {
    const body = (error as { body?: unknown }).body
    if (body && typeof body === 'object') {
      const code = (body as { error_code?: unknown }).error_code
      if (typeof code === 'string' && /^[A-Z_]{1,64}$/.test(code)) return code
    }
    if (typeof (error as { statusCode?: unknown }).statusCode === 'number') {
      return 'UNKNOWN'
    }
  }
  return 'LOCAL_ERROR'
}

function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size))
  return out
}

interface ItemRow {
  id: string
  plaidItemId: string
  accessTokenEncrypted: string
  syncCursor: string | null
  institutionId: string
  institutionName: string
  institutionSource: 'plaid' | 'manual'
}

async function loadItems(
  db: Database,
  onlyInstitution: string | undefined,
  onlyPlaidItemIds: string[] | undefined,
): Promise<ItemRow[]> {
  const rows = await db
    .select({
      id: plaidItems.id,
      plaidItemId: plaidItems.plaidItemId,
      accessTokenEncrypted: plaidItems.accessTokenEncrypted,
      syncCursor: plaidItems.syncCursor,
      institutionId: plaidItems.institutionId,
      institutionName: institutions.name,
      institutionSource: institutions.source,
    })
    .from(plaidItems)
    .innerJoin(institutions, eq(plaidItems.institutionId, institutions.id))
    .where(
      and(
        eq(plaidItems.status, 'active'),
        onlyInstitution
          ? sql`lower(${institutions.name}) = lower(${onlyInstitution})`
          : undefined,
        onlyPlaidItemIds
          ? inArray(plaidItems.plaidItemId, onlyPlaidItemIds)
          : undefined,
      ),
    )
    .orderBy(asc(institutions.name), asc(plaidItems.createdAt))
  if (onlyInstitution && rows.length === 0) {
    throw new PlaidSyncError('No active Plaid item for that institution name')
  }
  return rows
}

/** Upsert accounts and today's balance snapshots in one transaction. */
async function syncAccounts(
  db: Database,
  item: ItemRow,
  plaidAccounts: Awaited<
    ReturnType<PlaidSyncClient['accounts']['get']>
  >['accounts'],
  today: string,
): Promise<Map<string, string>> {
  // The schema can't enforce this (a check sees only its own row).
  if (item.institutionSource !== 'plaid') {
    throw new LocalSyncError('INSTITUTION_NOT_PLAID')
  }

  return db.transaction(async (tx) => {
    for (const a of plaidAccounts) {
      await tx
        .insert(accounts)
        .values({
          institutionId: item.institutionId,
          plaidAccountId: a.account_id,
          name: a.name,
          type: mapAccountType(a.type, a.subtype),
          last4: lastFour(a.mask),
        })
        .onConflictDoUpdate({
          target: accounts.plaidAccountId,
          set: {
            name: sql`excluded.name`,
            type: sql`excluded.type`,
            last4: sql`excluded.last4`,
            isActive: true,
            updatedAt: new Date(),
          },
          // Leave unchanged rows alone so a re-run changes nothing.
          setWhere: sql`${accounts.name} is distinct from excluded.name
            or ${accounts.type} is distinct from excluded.type
            or ${accounts.last4} is distinct from excluded.last4
            or ${accounts.isActive} is distinct from true`,
        })
    }

    const rows = await tx
      .select({ id: accounts.id, plaidAccountId: accounts.plaidAccountId })
      .from(accounts)
      .where(
        and(
          eq(accounts.institutionId, item.institutionId),
          inArray(
            accounts.plaidAccountId,
            plaidAccounts.map((a) => a.account_id),
          ),
        ),
      )
    const ids = new Map<string, string>()
    for (const r of rows) if (r.plaidAccountId) ids.set(r.plaidAccountId, r.id)

    for (const a of plaidAccounts) {
      const accountId = ids.get(a.account_id)
      if (!accountId) throw new LocalSyncError('ACCOUNT_NOT_FOUND')
      if (a.balances.current === null || a.balances.current === undefined) {
        continue
      }
      await tx
        .insert(balanceSnapshots)
        .values({
          accountId,
          date: today,
          balance: balanceAmount(a.type, a.balances.current),
        })
        .onConflictDoUpdate({
          target: [balanceSnapshots.accountId, balanceSnapshots.date],
          set: { balance: sql`excluded.balance`, updatedAt: new Date() },
          setWhere: sql`${balanceSnapshots.balance} is distinct from excluded.balance`,
        })
    }
    return ids
  })
}

type SyncPage = Awaited<ReturnType<PlaidSyncClient['transactions']['sync']>>

interface Fetched {
  added: SyncPage['added']
  modified: SyncPage['modified']
  removed: SyncPage['removed']
  nextCursor: string | undefined
}

/**
 * Page through /transactions/sync from the saved cursor. Nothing is written
 * here. If Plaid reports a mutation mid-pagination, discard the pages and
 * start over from the same saved cursor.
 */
async function fetchChanges(
  plaid: PlaidSyncClient,
  accessToken: string,
  savedCursor: string | null,
): Promise<Fetched> {
  for (let attempt = 0; ; attempt++) {
    try {
      const out: Fetched = {
        added: [],
        modified: [],
        removed: [],
        nextCursor: savedCursor ?? undefined,
      }
      let cursor = savedCursor ?? undefined
      for (;;) {
        const page = await plaid.transactions.sync({
          access_token: accessToken,
          cursor,
          count: PAGE_SIZE,
        })
        out.added.push(...page.added)
        out.modified.push(...page.modified)
        out.removed.push(...page.removed)
        cursor = page.next_cursor
        out.nextCursor = page.next_cursor
        if (!page.has_more) return out
      }
    } catch (error) {
      if (errorCode(error) === MUTATION && attempt < MAX_MUTATION_RESTARTS) {
        continue
      }
      throw error
    }
  }
}

/**
 * Apply one item's changes in a single DB transaction. The cursor is saved as
 * the last statement, so any failure rolls back and the next run retries from
 * the old cursor.
 *
 * Modified rows update only Plaid-owned fields. category_id, category_source,
 * and flow_type are never touched after insert, so manual and rule results
 * survive re-syncs.
 */
async function applyChanges(
  db: Database,
  item: ItemRow,
  accountIds: Map<string, string>,
  fetched: Fetched,
): Promise<void> {
  const byExternalId = new Map<string, MappedTransaction>()
  for (const t of [...fetched.added, ...fetched.modified]) {
    const mapped = mapTransaction(t)
    byExternalId.set(mapped.externalId, mapped)
  }
  const removedIds = fetched.removed.map((r) => r.transaction_id)

  await db.transaction(async (tx) => {
    for (const batch of chunks([...byExternalId.values()], BATCH_SIZE)) {
      await tx
        .insert(transactions)
        .values(
          batch.map((m) => {
            const accountId = accountIds.get(m.plaidAccountId)
            if (!accountId) throw new LocalSyncError('UNKNOWN_ACCOUNT')
            return {
              accountId,
              date: m.date,
              amount: m.amount,
              description: m.description,
              merchant: m.merchant,
              plaidCategory: m.plaidCategory,
              pending: m.pending,
              source: 'plaid' as const,
              externalId: m.externalId,
              dedupeKey: null,
              flowType: m.flowType,
            }
          }),
        )
        .onConflictDoUpdate({
          target: [transactions.accountId, transactions.externalId],
          targetWhere: sql`${transactions.externalId} is not null`,
          set: {
            date: sql`excluded.date`,
            amount: sql`excluded.amount`,
            description: sql`excluded.description`,
            merchant: sql`excluded.merchant`,
            plaidCategory: sql`excluded.plaid_category`,
            pending: sql`excluded.pending`,
            updatedAt: new Date(),
          },
        })
    }

    for (const batch of chunks(removedIds, BATCH_SIZE)) {
      await tx
        .delete(transactions)
        .where(
          and(
            eq(transactions.source, 'plaid'),
            inArray(transactions.externalId, batch),
            inArray(transactions.accountId, [...accountIds.values()]),
          ),
        )
    }

    if (fetched.nextCursor) {
      await tx
        .update(plaidItems)
        .set({ syncCursor: fetched.nextCursor })
        .where(eq(plaidItems.id, item.id))
    }
  })
}

async function syncItem(
  options: SyncOptions,
  item: ItemRow,
  today: string,
): Promise<ItemCounts> {
  const { plaid, db, decrypt } = options
  const accessToken = decrypt(item.accessTokenEncrypted, item.plaidItemId)

  const response = await plaid.accounts.get({ access_token: accessToken })
  const accountIds = await syncAccounts(db, item, response.accounts, today)
  const counts: ItemCounts = {
    accounts: response.accounts.length,
    added: 0,
    modified: 0,
    removed: 0,
  }

  const products = [
    ...(response.item.products ?? []),
    ...(response.item.billed_products ?? []),
  ] as string[]
  if (!products.includes('transactions')) return counts

  const fetched = await fetchChanges(plaid, accessToken, item.syncCursor)
  await applyChanges(db, item, accountIds, fetched)
  counts.added = fetched.added.length
  counts.modified = fetched.modified.length
  counts.removed = fetched.removed.length
  return counts
}

async function setStatus(
  db: Database,
  itemId: string,
  status: 'login_required' | 'error',
): Promise<void> {
  try {
    await db.update(plaidItems).set({ status }).where(eq(plaidItems.id, itemId))
  } catch {
    // Reporting the failure matters more than recording it.
  }
}

/** Sync every active item. One item failing never stops the others. */
export async function syncPlaid(options: SyncOptions): Promise<SyncSummary> {
  const { db, log } = options
  const today = localDate((options.now ?? (() => new Date()))())
  const items = await loadItems(
    db,
    options.onlyInstitution,
    options.onlyPlaidItemIds,
  )

  const total: SyncSummary = {
    items: items.length,
    failed: 0,
    accounts: 0,
    added: 0,
    modified: 0,
    removed: 0,
  }

  for (const item of items) {
    try {
      const c = await syncItem(options, item, today)
      total.accounts += c.accounts
      total.added += c.added
      total.modified += c.modified
      total.removed += c.removed
      log(
        `${item.institutionName}: ${c.accounts} accounts upserted, ` +
          `transactions ${c.added} added / ${c.modified} modified / ${c.removed} removed`,
      )
    } catch (error) {
      total.failed++
      const code = errorCode(error)
      if (code === 'ITEM_LOGIN_REQUIRED') {
        await setStatus(db, item.id, 'login_required')
      } else if (ERROR_STATUS_CODES.has(code)) {
        await setStatus(db, item.id, 'error')
      }
      log(`${item.institutionName}: failed (${code})`)
    }
  }

  log(
    `Total: ${total.items - total.failed}/${total.items} institutions synced, ` +
      `${total.accounts} accounts upserted, transactions ${total.added} added / ` +
      `${total.modified} modified / ${total.removed} removed` +
      (total.failed > 0 ? `, ${total.failed} failed` : ''),
  )
  return total
}
