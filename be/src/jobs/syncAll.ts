/**
 * The unattended data refresh behind `npm run sync:all`: take a lock, sync
 * every Plaid item (transactions and investments), then classify.
 *
 * - Single instance: a session-level Postgres advisory lock is held for the
 *   whole run. If another run holds it, this run does nothing and exits 0.
 * - Retries: transient Plaid failures (network, 429, 5xx) are retried up to
 *   2 times per institution with backoff (plaid/retry.ts).
 * - Classification runs if at least one institution synced (or there are no
 *   Plaid items at all), and is skipped on a hard failure.
 * - Exit codes: 0 success, 1 partial failure, 2 hard failure.
 * - On 1 or 2, one generic alert can be sent (counts only).
 *
 * OUTPUT RULE: one line per step, counts only, then a final line with the
 * exit code's meaning. Never institution or account names, ids, tokens,
 * amounts, merchants, or error messages. syncPlaid's own per-institution
 * lines (which name institutions) are not printed.
 */
import { count, eq, inArray } from 'drizzle-orm'
import type pg from 'pg'
import type { Database } from '../db/client.js'
import { accounts, plaidItems } from '../db/schema.js'
import type { PlaidSyncClient } from '../plaid/client.js'
import { type RetryOptions, withRetries } from '../plaid/retry.js'
import { type SyncSummary, syncPlaid } from '../plaid/sync.js'
import { type ClassifySummary, runClassification } from './classify.js'

/** Advisory lock key for sync:all ("PFDSY" as a number). */
export const SYNC_ALL_LOCK_KEY = 0x5046445359

export type ExitCode = 0 | 1 | 2

export const EXIT_MEANINGS: Record<ExitCode, string> = {
  0: 'success',
  1: 'partial failure (some institutions or steps failed)',
  2: 'hard failure (nothing could run; classification skipped)',
}

export interface SyncAllOptions {
  db: Database
  /** Used for the lock's dedicated connection. */
  pool: pg.Pool
  plaid: PlaidSyncClient
  decrypt: (payload: string, aad: string) => string
  log: (line: string) => void
  /** Sends one alert message; resolves false if it couldn't be sent. */
  alert?: (message: string) => Promise<boolean>
  retry?: RetryOptions
  lockKey?: number
  now?: () => Date
  /** APP_TIMEZONE: decides which day the balance snapshots belong to. */
  timeZone?: string
  /** Limit to these Plaid item IDs and their accounts (tests stay isolated). */
  onlyPlaidItemIds?: string[]
}

export interface SyncAllResult {
  exitCode: ExitCode
  /** True when another run held the lock and nothing was done. */
  skippedLocked: boolean
  sync?: SyncSummary
  classify?: ClassifySummary
  /** Institutions counted for the alert: failing and total. */
  failing: number
  total: number
  loginRequired: number
  retries: number
  alertMessage?: string
}

interface StatusCounts {
  loginRequired: number
  error: number
}

async function countStatuses(
  db: Database,
  onlyPlaidItemIds: string[] | undefined,
): Promise<StatusCounts> {
  const rows = await db
    .select({ status: plaidItems.status, n: count() })
    .from(plaidItems)
    .where(
      onlyPlaidItemIds
        ? inArray(plaidItems.plaidItemId, onlyPlaidItemIds)
        : undefined,
    )
    .groupBy(plaidItems.status)
  const of = (status: string) => rows.find((r) => r.status === status)?.n ?? 0
  return { loginRequired: of('login_required'), error: of('error') }
}

/** Account ids under the given items' institutions (test isolation only). */
async function scopedAccountIds(
  db: Database,
  plaidItemIds: string[],
): Promise<string[]> {
  if (plaidItemIds.length === 0) return []
  const rows = await db
    .selectDistinct({ id: accounts.id })
    .from(accounts)
    .innerJoin(plaidItems, eq(plaidItems.institutionId, accounts.institutionId))
    .where(inArray(plaidItems.plaidItemId, plaidItemIds))
  return rows.map((r) => r.id)
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

export function formatSyncLine(
  s: SyncSummary,
  extra: { retries: number; preInactive: number; loginRequired: number },
): string {
  const synced = s.items - s.failed
  const parts = [
    `Sync: ${synced}/${s.items} active institutions synced, ${s.failed} failed, ${plural(extra.retries, 'retry', 'retries')}`,
    `${s.accounts} accounts, transactions ${s.added} added / ${s.modified} modified / ${s.removed} removed, holdings ${s.holdings}, trades ${s.tradesAdded} added / ${s.tradesUpdated} updated`,
  ]
  const attention: string[] = []
  if (extra.preInactive > 0) {
    attention.push(
      `${extra.preInactive} not synced (already needing attention)`,
    )
  }
  if (extra.loginRequired > 0) {
    attention.push(`${extra.loginRequired} need re-login`)
  }
  return attention.length > 0
    ? `${parts.join('; ')}; ${attention.join(', ')}`
    : parts.join('; ')
}

export function formatClassifyLine(c: ClassifySummary): string {
  return (
    `Classify: ${c.updated} transactions updated, ${c.pairsCreated} transfer pairs created, ` +
    `${c.categorizedFromPlaid} categorized from Plaid, ${c.categorizedByRule} by rule, ` +
    `${c.ambiguous} ambiguous legs, ${c.invalidRules} invalid rules skipped`
  )
}

/** The one alert message for a run that didn't succeed. Counts only. */
export function buildAlertMessage(r: {
  failing: number
  total: number
  loginRequired: number
  classify: 'ran' | 'failed' | 'skipped'
}): string {
  const parts = [
    `Finance sync finished with ${r.failing} of ${r.total} institutions failing.`,
  ]
  if (r.loginRequired > 0) {
    parts.push(`${r.loginRequired} institution(s) need re-login.`)
  }
  if (r.classify === 'failed') parts.push('Classification failed.')
  if (r.classify === 'skipped') parts.push('Classification was skipped.')
  return parts.join(' ')
}

export const DB_UNREACHABLE_ALERT =
  'Finance sync failed: the database could not be reached. Nothing was synced.'
export const SYNC_NOT_STARTED_ALERT =
  'Finance sync failed before any institution was synced. Classification was skipped.'

export async function runSyncAll(
  options: SyncAllOptions,
): Promise<SyncAllResult> {
  const { pool, log } = options
  const lockKey = options.lockKey ?? SYNC_ALL_LOCK_KEY
  const result: SyncAllResult = {
    exitCode: 0,
    skippedLocked: false,
    failing: 0,
    total: 0,
    loginRequired: 0,
    retries: 0,
  }

  const finish: Finish = async (exitCode, alertMessage) => {
    result.exitCode = exitCode
    if (exitCode !== 0 && alertMessage) {
      result.alertMessage = alertMessage
      if (!options.alert) {
        log('Alert: not configured')
      } else {
        let sent: boolean
        try {
          sent = await options.alert(alertMessage)
        } catch {
          sent = false
        }
        log(sent ? 'Alert: sent' : 'Alert: could not be sent (details hidden)')
      }
    }
    log(`Exit ${exitCode}: ${EXIT_MEANINGS[exitCode]}`)
    return result
  }

  // 1. Lock, on its own connection: a session lock belongs to a connection.
  let lockClient: pg.PoolClient
  try {
    lockClient = await pool.connect()
  } catch {
    log('Database: unreachable; sync and classify skipped')
    return finish(2, DB_UNREACHABLE_ALERT)
  }
  let lockBroken = false
  try {
    let locked: boolean
    try {
      const res = await lockClient.query<{ locked: boolean }>(
        'select pg_try_advisory_lock($1::bigint) as locked',
        [lockKey],
      )
      locked = res.rows[0]?.locked === true
    } catch {
      lockBroken = true
      log('Database: unreachable; sync and classify skipped')
      return await finish(2, DB_UNREACHABLE_ALERT)
    }
    if (!locked) {
      result.skippedLocked = true
      log('Another sync:all run is in progress; this run did nothing')
      log('Exit 0: skipped (another run holds the lock)')
      return result
    }

    try {
      return await runLocked(options, result, finish)
    } finally {
      try {
        await lockClient.query('select pg_advisory_unlock($1::bigint)', [
          lockKey,
        ])
      } catch {
        // Closing the connection below releases a session lock anyway.
        lockBroken = true
      }
    }
  } finally {
    lockClient.release(lockBroken)
  }
}

type Finish = (
  exitCode: ExitCode,
  alertMessage?: string,
) => Promise<SyncAllResult>

/** Steps 2 and 3, run while the lock is held. */
async function runLocked(
  o: SyncAllOptions,
  r: SyncAllResult,
  done: Finish,
): Promise<SyncAllResult> {
  const { db, log, onlyPlaidItemIds } = o
  // 2. Sync. Items already needing attention aren't synced (sync handles
  // `active` items only) but count as failing institutions.
  let before: StatusCounts
  let summary: SyncSummary
  const retrying = withRetries(o.plaid, o.retry)
  try {
    before = await countStatuses(db, onlyPlaidItemIds)
    summary = await syncPlaid({
      plaid: retrying.client,
      db,
      decrypt: o.decrypt,
      onlyPlaidItemIds,
      now: o.now,
      timeZone: o.timeZone,
      // Its lines name institutions: keep them out of this output.
      log: () => {},
    })
  } catch {
    r.retries = retrying.stats.retries
    log('Sync: could not start (details hidden); classify skipped')
    return done(2, SYNC_NOT_STARTED_ALERT)
  }
  r.sync = summary
  r.retries = retrying.stats.retries

  const preInactive = before.loginRequired + before.error
  let after: StatusCounts = before
  try {
    after = await countStatuses(db, onlyPlaidItemIds)
  } catch {
    // Counts only feed the output and the alert.
  }
  r.loginRequired = after.loginRequired
  r.total = summary.items + preInactive
  r.failing = summary.failed + preInactive
  const synced = summary.items - summary.failed

  if (summary.items === 0 && preInactive === 0) {
    log('Sync: no Plaid items to sync')
  } else {
    log(
      formatSyncLine(summary, {
        retries: r.retries,
        preInactive,
        loginRequired: after.loginRequired,
      }),
    )
  }

  // 3. Classify, unless nothing could be synced.
  if (r.total > 0 && synced === 0) {
    log('Classify: skipped (no institution synced)')
    return done(
      2,
      buildAlertMessage({
        failing: r.failing,
        total: r.total,
        loginRequired: r.loginRequired,
        classify: 'skipped',
      }),
    )
  }

  let classifyFailed = false
  try {
    const accountIds = onlyPlaidItemIds
      ? await scopedAccountIds(db, onlyPlaidItemIds)
      : undefined
    if (accountIds && accountIds.length === 0) {
      log('Classify: no accounts in scope')
    } else {
      r.classify = await runClassification({ db, dryRun: false, accountIds })
      log(formatClassifyLine(r.classify))
    }
  } catch {
    classifyFailed = true
    log('Classify: failed (details hidden)')
  }

  if (r.failing === 0 && !classifyFailed) return done(0)
  return done(
    1,
    buildAlertMessage({
      failing: r.failing,
      total: r.total,
      loginRequired: r.loginRequired,
      classify: classifyFailed ? 'failed' : 'ran',
    }),
  )
}
