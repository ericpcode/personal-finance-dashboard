/**
 * alerts:check-stale: notice jobs that stopped working.
 *
 * - backup_stale (P1): the newest database or tokens backup is more than 14
 *   days old, from the timestamp in the file NAME. Contents are never read
 *   and names are never printed.
 * - sync_stale (P2): no successful sync in over 36 hours, from job_runs.
 * - database_unreachable (P1): the database cannot be reached.
 * - storage_nearing_limit and plaid_item_limit_near (P3): checked on Mondays
 *   only (in APP_TIMEZONE), so they do not repeat daily without any stored
 *   state. Each needs its limit set (STORAGE_LIMIT_MB, PLAID_ITEM_LIMIT).
 *
 * Everything outside the logic is injected, so this runs in tests with fake
 * file names, a fake clock, and a fake database. Printed lines hold counts
 * and fixed text only.
 */
import { classifyError } from '../http/classify.js'
import type { Alerter } from './alerter.js'
import type { AlertId } from './catalog.js'
import {
  atLimitWarning,
  checkBackups,
  checkOffsite,
  checkSyncStaleness,
  isMonday,
  percentUsed,
  ALL_KINDS_EXPECTED,
  type BackupFileKind,
  type ExpectedKinds,
  type SyncRunRow,
} from './stale.js'

export interface StaleCheckDb {
  /** The recorded newest offsite copy per kind (UTC stamps), or null. */
  readOffsiteNewest(): Promise<{ db: string | null; tokens: string | null }>
  readSyncRun(): Promise<SyncRunRow | null>
  databaseSizeBytes(): Promise<bigint>
  plaidItemCount(): Promise<number>
}

export interface StaleCheckOptions {
  now: Date
  timeZone: string
  /** File names of one kind of backup (never contents). [] if none or no folder. */
  listBackups(kind: BackupFileKind): Promise<string[]>
  /** Which backup kinds to expect. Defaults to both (database and tokens). */
  expectedKinds?: ExpectedKinds
  /**
   * True when offsite copies are switched on (OFFSITE_REMOTE is set). Off by
   * default: the offsite check then does nothing.
   */
  offsiteEnabled?: boolean
  /** Absent when no database is configured: the database checks are skipped. */
  db?: StaleCheckDb
  limits: { storageMb?: number; plaidItems?: number }
  alerter: Alerter
  log: (line: string) => void
}

export interface StaleCheckResult {
  /** Alert ids raised by this check. */
  raised: AlertId[]
  /** True when the database checks could not run for lack of a database. */
  skippedDatabase: boolean
}

const MIB = 1024n * 1024n

export async function runStaleCheck(
  o: StaleCheckOptions,
): Promise<StaleCheckResult> {
  const raised: AlertId[] = []
  const raise = async (
    id: AlertId,
    fields?: Parameters<Alerter['raise']>[1],
  ) => {
    const outcome = await o.alerter.raise(id, fields)
    if (outcome !== 'duplicate' && outcome !== 'summary_off') raised.push(id)
  }

  // 1. Backups: from file names only.
  const expected = o.expectedKinds ?? ALL_KINDS_EXPECTED
  let names = { db: [] as string[], tokens: [] as string[] }
  try {
    names = {
      db: expected.db ? await o.listBackups('db') : [],
      tokens: expected.tokens ? await o.listBackups('tokens') : [],
    }
  } catch {
    // An unreadable folder is the same as no backups.
  }
  const backups = checkBackups(names, o.now, expected)
  const age = (d: number | null, isExpected: boolean) =>
    !isExpected ? 'not checked' : d === null ? 'none' : `${d} days`
  o.log(
    `Check: newest backup: database ${age(backups.ageDays.database, expected.db)}, tokens ${age(backups.ageDays.tokens, expected.tokens)}`,
  )
  if (backups.staleKind) {
    await raise('backup_stale', {
      backupKind: backups.staleKind,
      ...(backups.staleAgeDays === null
        ? {}
        : { ageDays: backups.staleAgeDays }),
    })
  }

  // 2. Database checks.
  if (!o.db) {
    if (o.offsiteEnabled) {
      o.log('Check: offsite copies cannot be checked without a database')
    }
    o.log('Check: no database configured; sync and limit checks skipped')
    return { raised, skippedDatabase: true }
  }
  const db = o.db
  let unreachable = false
  /** Runs a database step. A fixed code on failure, never the error. */
  async function step<T>(
    what: string,
    run: () => Promise<T>,
  ): Promise<T | undefined> {
    if (unreachable) return undefined
    try {
      return await run()
    } catch (error) {
      const c = classifyError(error)
      if (c.reason === 'database_unavailable') {
        unreachable = true
        o.log('Check: database unreachable; remaining checks skipped')
        await raise('database_unreachable')
      } else if (c.sqlstate === '42P01') {
        o.log(`Check: ${what} unavailable (table missing: run db:migrate)`)
      } else {
        o.log(`Check: ${what} unavailable (query failed)`)
      }
      return undefined
    }
  }

  // Offsite copies: from what backup:offsite recorded, no network. A kind
  // whose local backup is already stale is left to backup_stale, so one
  // cause does not raise two alerts.
  if (o.offsiteEnabled) {
    const newest = await step('offsite state', () => db.readOffsiteNewest())
    if (newest !== undefined) {
      const localStale = {
        db: backups.staleKind?.includes('database') ?? false,
        tokens: backups.staleKind?.includes('tokens') ?? false,
      }
      const offsite = checkOffsite(newest, o.now, {
        db: expected.db && !localStale.db,
        tokens: expected.tokens && !localStale.tokens,
      })
      o.log(
        `Check: newest offsite copy: database ${age(offsite.ageDays.database, expected.db)}, tokens ${age(offsite.ageDays.tokens, expected.tokens)}`,
      )
      if (offsite.staleKind) {
        await raise('offsite_copy_too_old', {
          backupKind: offsite.staleKind,
          ...(offsite.staleAgeDays === null
            ? {}
            : { ageDays: offsite.staleAgeDays }),
        })
      }
    }
  }

  const row = await step('sync status', () => db.readSyncRun())
  if (row !== undefined) {
    const sync = checkSyncStaleness(row, o.now)
    if (!sync) {
      o.log('Check: no sync run recorded yet; sync_stale skipped')
    } else if (sync.stale) {
      o.log(`Check: last successful sync was ${sync.ageDays} days ago`)
      await raise('sync_stale', { ageDays: sync.ageDays })
    } else {
      o.log('Check: sync is recent')
    }
  }

  // 3. Weekly limit checks (Mondays only).
  if (!isMonday(o.now, o.timeZone)) {
    o.log('Check: storage and Plaid item limits are checked on Mondays')
    return { raised, skippedDatabase: false }
  }
  if (o.limits.storageMb === undefined) {
    o.log('Check: STORAGE_LIMIT_MB not set; storage check skipped')
  } else {
    const bytes = await step('database size', () => db.databaseSizeBytes())
    if (bytes !== undefined) {
      const percent = percentUsed(bytes, BigInt(o.limits.storageMb) * MIB)
      o.log(`Check: storage ${percent}% of the limit`)
      if (atLimitWarning(percent)) {
        await raise('storage_nearing_limit', { percentUsed: percent })
      }
    }
  }
  if (o.limits.plaidItems === undefined) {
    o.log('Check: PLAID_ITEM_LIMIT not set; item limit check skipped')
  } else {
    const items = await step('item count', () => db.plaidItemCount())
    if (items !== undefined) {
      const percent = percentUsed(BigInt(items), BigInt(o.limits.plaidItems))
      o.log(`Check: ${items} Plaid items, ${percent}% of the limit`)
      if (atLimitWarning(percent)) {
        await raise('plaid_item_limit_near', { items, percentUsed: percent })
      }
    }
  }
  return { raised, skippedDatabase: false }
}
