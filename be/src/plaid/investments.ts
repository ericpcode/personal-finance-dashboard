/**
 * Plaid investments: holdings (/investments/holdings/get) and trades
 * (/investments/transactions/get). Called from sync.ts, one item at a time,
 * after accounts exist. Both functions only write to the database; they print
 * nothing. Counts are returned to the caller.
 */
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { holdings, trades } from '../db/schema.js'
import type { PlaidSyncClient } from './client.js'
import { daysBefore } from './dates.js'
import {
  accountKind,
  resolveResponseAccounts,
  type AccountKind,
} from './accounts.js'
import { mapHoldings, mapTrade, type MappedTrade } from './mapping.js'

/** First sync of an account: how far back to load trades. */
export const BACKFILL_DAYS = 365
/** Later syncs: overlap window, re-fetched and upserted every run. */
export const OVERLAP_DAYS = 30
const PAGE_SIZE = 500
const BATCH_SIZE = 500

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size))
  return out
}

/** The item an investments step runs for. */
export interface ItemRef {
  institutionId: string
  institutionSource: 'plaid' | 'manual'
}

/** Accounts an investments step created or had to skip, by kind only. */
export interface AccountReport {
  created: AccountKind[]
  skipped: AccountKind[]
}

export interface HoldingsResult extends AccountReport {
  written: number
  /** plaid_account_id -> accounts.id for every account in the response */
  resolved: Map<string, string>
}

/**
 * Replace today's holdings for every investment account Plaid returns, one
 * DB transaction per account, so closed positions disappear. Earlier days are
 * never touched: history accumulates one day at a time.
 *
 * Accounts are resolved one at a time (see resolveResponseAccounts): one we
 * don't have yet is created from the response, and one that can't be used is
 * skipped without stopping the others. Holdings that name an account the
 * response doesn't list are skipped too.
 */
export async function syncHoldings(args: {
  plaid: PlaidSyncClient
  db: Database
  accessToken: string
  item: ItemRef
  /** plaid_account_id -> our accounts.id, accounts already known */
  accountIds: Map<string, string>
  today: string
}): Promise<HoldingsResult> {
  const { plaid, db, accessToken, item, accountIds, today } = args
  const res = await plaid.investments.getHoldings({ access_token: accessToken })
  const mapped = mapHoldings(res.holdings, res.securities)

  const { resolved, created, skipped } = await resolveResponseAccounts({
    db,
    institutionId: item.institutionId,
    institutionSource: item.institutionSource,
    responseAccounts: res.accounts,
    known: accountIds,
  })

  const byAccount = new Map<string, typeof mapped>()
  for (const id of resolved.keys()) byAccount.set(id, [])
  const listed = new Set(res.accounts.map((a) => a.account_id))
  for (const h of mapped) {
    const list = byAccount.get(h.plaidAccountId)
    if (list) {
      list.push(h)
    } else if (!listed.has(h.plaidAccountId)) {
      // A holding for an account the response never described.
      if (!skipped.some((k) => k.key === h.plaidAccountId)) {
        skipped.push(accountKind(h.plaidAccountId, null, null))
      }
    }
    // Otherwise the account was listed but skipped; already reported.
  }

  let written = 0
  for (const [plaidAccountId, rows] of byAccount) {
    const accountId = resolved.get(plaidAccountId)
    if (!accountId) continue
    await db.transaction(async (tx) => {
      await tx
        .delete(holdings)
        .where(and(eq(holdings.accountId, accountId), eq(holdings.asOf, today)))
      for (const batch of chunks(rows, BATCH_SIZE)) {
        await tx.insert(holdings).values(
          batch.map((h) => ({
            accountId,
            symbol: h.symbol,
            quantity: h.quantity,
            costBasis: h.costBasis,
            securityName: h.securityName,
            securityType: h.securityType,
            price: h.price,
            marketValue: h.marketValue,
            asOf: today,
          })),
        )
      }
    })
    written += rows.length
  }
  return { written, resolved, created, skipped }
}

type TradesPage = Awaited<
  ReturnType<PlaidSyncClient['investments']['getTransactions']>
>['response']

/**
 * Fetch every investment transaction in a window with count/offset paging,
 * until the reported total is reached (or a page comes back empty).
 */
async function fetchTrades(
  plaid: PlaidSyncClient,
  accessToken: string,
  plaidAccountIds: string[],
  startDate: string,
  endDate: string,
): Promise<TradesPage[]> {
  const pages: TradesPage[] = []
  let offset = 0
  for (;;) {
    const page = await plaid.investments.getTransactions({
      access_token: accessToken,
      start_date: startDate,
      end_date: endDate,
      options: { account_ids: plaidAccountIds, count: PAGE_SIZE, offset },
    })
    const r = page.response
    pages.push(r)
    offset += r.investment_transactions.length
    if (r.investment_transactions.length === 0) break
    if (offset >= r.total_investment_transactions) break
  }
  return pages
}

export interface TradeCounts extends AccountReport {
  added: number
  updated: number
}

/**
 * Sync trades for the item's investment accounts. An account with no trades
 * yet gets a BACKFILL_DAYS window; an account that has some gets an
 * OVERLAP_DAYS window. Trades are upserted on (account_id, external_id); a
 * row is rewritten only if a value changed, so re-runs change nothing.
 *
 * Limitation: this endpoint can't report removed trades, so a trade Plaid
 * later drops stays in our table. Cancels arrive as their own `other` rows.
 */
export async function syncTrades(args: {
  plaid: PlaidSyncClient
  db: Database
  accessToken: string
  /** plaid_account_id -> our accounts.id, investment accounts only */
  item: ItemRef
  /** plaid_account_id -> accounts.id, the accounts to request */
  accountIds: Map<string, string>
  now: Date
  /** IANA zone that decides which calendar day `now` is. */
  timeZone?: string
}): Promise<TradeCounts> {
  const { plaid, db, accessToken, item, accountIds, now, timeZone } = args
  const counts: TradeCounts = { added: 0, updated: 0, created: [], skipped: [] }
  if (accountIds.size === 0) return counts

  const haveTrades = new Set(
    (
      await db
        .selectDistinct({ accountId: trades.accountId })
        .from(trades)
        .where(inArray(trades.accountId, [...accountIds.values()]))
    ).map((r) => r.accountId),
  )
  const backfill: string[] = []
  const overlap: string[] = []
  for (const [plaidId, id] of accountIds) {
    ;(haveTrades.has(id) ? overlap : backfill).push(plaidId)
  }

  const endDate = daysBefore(now, 0, timeZone)
  const pages: TradesPage[] = []
  if (backfill.length > 0) {
    pages.push(
      ...(await fetchTrades(
        plaid,
        accessToken,
        backfill,
        daysBefore(now, BACKFILL_DAYS, timeZone),
        endDate,
      )),
    )
  }
  if (overlap.length > 0) {
    pages.push(
      ...(await fetchTrades(
        plaid,
        accessToken,
        overlap,
        daysBefore(now, OVERLAP_DAYS, timeZone),
        endDate,
      )),
    )
  }

  const securities = new Map(
    pages.flatMap((p) => p.securities).map((s) => [s.security_id, s]),
  )

  // The response can list accounts we didn't ask for or don't have yet.
  const { resolved, created, skipped } = await resolveResponseAccounts({
    db,
    institutionId: item.institutionId,
    institutionSource: item.institutionSource,
    responseAccounts: pages.flatMap((p) => p.accounts),
    known: accountIds,
  })
  counts.created = created
  counts.skipped = skipped

  const mapped = new Map<string, MappedTrade & { accountId: string }>()
  for (const t of pages.flatMap((p) => p.investment_transactions)) {
    const m = mapTrade(t, securities)
    if (!m) continue
    const accountId =
      accountIds.get(m.plaidAccountId) ?? resolved.get(m.plaidAccountId)
    if (!accountId) {
      // Not usable: counted once per account, never fails the item.
      if (!skipped.some((k) => k.key === m.plaidAccountId)) {
        skipped.push(accountKind(m.plaidAccountId, null, null))
      }
      continue
    }
    mapped.set(`${accountId}\u0000${m.externalId}`, { ...m, accountId })
  }

  await db.transaction(async (tx) => {
    for (const batch of chunks([...mapped.values()], BATCH_SIZE)) {
      const existing = await tx
        .select()
        .from(trades)
        .where(
          and(
            inArray(trades.accountId, [
              ...new Set(batch.map((b) => b.accountId)),
            ]),
            inArray(
              trades.externalId,
              batch.map((b) => b.externalId),
            ),
          ),
        )
      const byKey = new Map(
        existing.map((e) => [`${e.accountId}\u0000${e.externalId}`, e]),
      )

      const toWrite: typeof batch = []
      for (const m of batch) {
        const old = byKey.get(`${m.accountId}\u0000${m.externalId}`)
        if (!old) {
          counts.added++
          toWrite.push(m)
        } else if (
          old.date !== m.date ||
          old.type !== m.type ||
          old.symbol !== m.symbol ||
          old.quantity !== m.quantity ||
          old.price !== m.price ||
          old.amount !== m.amount ||
          old.fees !== m.fees
        ) {
          counts.updated++
          toWrite.push(m)
        }
      }
      if (toWrite.length === 0) continue

      await tx
        .insert(trades)
        .values(
          toWrite.map((m) => ({
            accountId: m.accountId,
            date: m.date,
            type: m.type,
            symbol: m.symbol,
            quantity: m.quantity,
            price: m.price,
            amount: m.amount,
            fees: m.fees,
            source: 'plaid' as const,
            externalId: m.externalId,
            dedupeKey: null,
          })),
        )
        .onConflictDoUpdate({
          target: [trades.accountId, trades.externalId],
          targetWhere: sql`${trades.externalId} is not null`,
          set: {
            date: sql`excluded.date`,
            type: sql`excluded.type`,
            symbol: sql`excluded.symbol`,
            quantity: sql`excluded.quantity`,
            price: sql`excluded.price`,
            amount: sql`excluded.amount`,
            fees: sql`excluded.fees`,
            updatedAt: new Date(),
          },
        })
    }
  })
  return counts
}
