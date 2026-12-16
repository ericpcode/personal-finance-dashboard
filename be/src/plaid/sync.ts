/**
 * Plaid sync for every active plaid_items row: accounts, daily balance
 * snapshots, transactions, and investments (holdings and trades, in
 * investments.ts). Each product runs on its own, so one failing or being
 * unavailable never stops the others or the other items.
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
import { localDate } from './dates.js'
import {
  ERROR_STATUS_CODES,
  errorCode,
  LocalSyncError,
  MUTATION_CODE,
  PlaidSyncError,
  SKIP_PRODUCT_CODES,
} from './errors.js'
import { syncHoldings, syncTrades } from './investments.js'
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
  /** Run one product only. Accounts and balances always run. */
  only?: SyncProduct
  /** Clock, for tests. Used for snapshot, holdings, and trade dates. */
  now?: () => Date
  /** Receives safe output lines only. */
  log: (line: string) => void
}

export type SyncProduct = 'transactions' | 'investments'

export interface ItemCounts {
  accounts: number
  added: number
  modified: number
  removed: number
  holdings: number
  tradesAdded: number
  tradesUpdated: number
}

// Re-exported for the CLI and tests.
export { errorCode, PlaidSyncError }

export interface SyncSummary extends ItemCounts {
  items: number
  failed: number
}

const MAX_MUTATION_RESTARTS = 3
const PAGE_SIZE = 500
const BATCH_SIZE = 500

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
      if (
        errorCode(error) === MUTATION_CODE &&
        attempt < MAX_MUTATION_RESTARTS
      ) {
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

interface ItemResult {
  counts: ItemCounts
  /** Output fragments, joined into one line. Counts and codes only. */
  parts: string[]
  /** Codes of products that failed (skips are not failures). */
  failures: string[]
}

const INVESTMENT_PLAID_TYPES = new Set(['investment', 'brokerage'])

async function syncItem(
  options: SyncOptions,
  item: ItemRow,
  today: string,
  now: Date,
): Promise<ItemResult> {
  const { plaid, db, decrypt, only } = options
  const accessToken = decrypt(item.accessTokenEncrypted, item.plaidItemId)

  // Accounts and balances always run: they're how we learn the item's
  // products and account IDs. A failure here fails the whole item.
  const response = await plaid.accounts.get({ access_token: accessToken })
  const accountIds = await syncAccounts(db, item, response.accounts, today)
  const counts: ItemCounts = {
    accounts: response.accounts.length,
    added: 0,
    modified: 0,
    removed: 0,
    holdings: 0,
    tradesAdded: 0,
    tradesUpdated: 0,
  }
  const parts = [`${counts.accounts} accounts upserted`]
  const failures: string[] = []

  /** Run one product; its failure or skip never stops the next product. */
  async function product(
    label: string,
    run: () => Promise<string>,
  ): Promise<void> {
    try {
      parts.push(await run())
    } catch (error) {
      const code = errorCode(error)
      if (SKIP_PRODUCT_CODES.has(code)) {
        parts.push(`${label} skipped (${code})`)
      } else {
        parts.push(`${label} failed (${code})`)
        failures.push(code)
      }
    }
  }

  const products = [
    ...(response.item.products ?? []),
    ...(response.item.billed_products ?? []),
  ] as string[]

  if (only !== 'investments' && products.includes('transactions')) {
    await product('transactions', async () => {
      const fetched = await fetchChanges(plaid, accessToken, item.syncCursor)
      await applyChanges(db, item, accountIds, fetched)
      counts.added = fetched.added.length
      counts.modified = fetched.modified.length
      counts.removed = fetched.removed.length
      return `transactions ${counts.added} added / ${counts.modified} modified / ${counts.removed} removed`
    })
  }

  const investmentAccountIds = new Map<string, string>()
  for (const a of response.accounts) {
    const id = accountIds.get(a.account_id)
    if (id && INVESTMENT_PLAID_TYPES.has(a.type)) {
      investmentAccountIds.set(a.account_id, id)
    }
  }
  if (
    only !== 'transactions' &&
    products.includes('investments') &&
    investmentAccountIds.size > 0
  ) {
    await product('holdings', async () => {
      counts.holdings = await syncHoldings({
        plaid,
        db,
        accessToken,
        accountIds: investmentAccountIds,
        today,
      })
      return `holdings ${counts.holdings} upserted`
    })
    await product('trades', async () => {
      const t = await syncTrades({
        plaid,
        db,
        accessToken,
        accountIds: investmentAccountIds,
        now,
      })
      counts.tradesAdded = t.added
      counts.tradesUpdated = t.updated
      return `trades ${t.added} added / ${t.updated} updated`
    })
  }

  return { counts, parts, failures }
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

/** Mark the item if a failure says it needs the owner's attention. */
async function applyFailureStatus(
  db: Database,
  itemId: string,
  codes: string[],
): Promise<void> {
  if (codes.includes('ITEM_LOGIN_REQUIRED')) {
    await setStatus(db, itemId, 'login_required')
  } else if (codes.some((c) => ERROR_STATUS_CODES.has(c))) {
    await setStatus(db, itemId, 'error')
  }
}

/** Sync every active item. One item failing never stops the others. */
export async function syncPlaid(options: SyncOptions): Promise<SyncSummary> {
  const { db, log, only } = options
  const now = (options.now ?? (() => new Date()))()
  const today = localDate(now)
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
    holdings: 0,
    tradesAdded: 0,
    tradesUpdated: 0,
  }

  for (const item of items) {
    try {
      const r = await syncItem(options, item, today, now)
      for (const k of Object.keys(r.counts) as (keyof ItemCounts)[]) {
        total[k] += r.counts[k]
      }
      if (r.failures.length > 0) {
        total.failed++
        await applyFailureStatus(db, item.id, r.failures)
      }
      log(`${item.institutionName}: ${r.parts.join(', ')}`)
    } catch (error) {
      total.failed++
      const code = errorCode(error)
      await applyFailureStatus(db, item.id, [code])
      log(`${item.institutionName}: failed (${code})`)
    }
  }

  const sections = [`${total.accounts} accounts upserted`]
  if (only !== 'investments') {
    sections.push(
      `transactions ${total.added} added / ${total.modified} modified / ${total.removed} removed`,
    )
  }
  if (only !== 'transactions') {
    sections.push(
      `holdings ${total.holdings} upserted`,
      `trades ${total.tradesAdded} added / ${total.tradesUpdated} updated`,
    )
  }
  log(
    `Total: ${total.items - total.failed}/${total.items} institutions synced, ` +
      sections.join(', ') +
      (total.failed > 0 ? `, ${total.failed} failed` : ''),
  )
  return total
}
