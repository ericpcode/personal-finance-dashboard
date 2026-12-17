/**
 * Notice jobs that stopped working, and alert. Run daily on a schedule:
 *
 *   npm run alerts:check-stale
 *
 * Raises backup_stale (a backup is over 14 days old, from the file names in
 * BACKUP_DIR), sync_stale (no successful sync in 36 hours, from job_runs),
 * database_unreachable, and on Mondays storage_nearing_limit and
 * plaid_item_limit_near (when STORAGE_LIMIT_MB / PLAID_ITEM_LIMIT are set).
 * Needs DATABASE_URL for the database checks; the backup check works without
 * it. Exit codes: 0 nothing to report, 1 an alert was raised, 2 it could not
 * run fully (configuration). Prints counts and fixed text only: never backup
 * file names, a webhook, or an error message. See docs/ALERTS.md.
 */
import { createAlerterFromEnv } from '../src/alerts/alerter.js'
import { runStaleCheck } from '../src/alerts/checkStale.js'
import { createStaleCheckDb } from '../src/alerts/staleDb.js'
import { parseExpectedKinds, parsePositiveInt } from '../src/alerts/stale.js'
import {
  type Env,
  isOffsiteEnabled,
  loadEnv,
  requireDatabaseUrl,
} from '../src/config/env.js'
import { createDb } from '../src/db/client.js'
import { stampedError, stampedLog } from '../src/logging/timestamp.js'
import { runGuarded, withoutForce } from '../src/jobs/runnerGuard.js'
import { listBackups, resolveBackupDir } from './backup/paths.js'

// This job's output goes to a log file: every line gets a UTC timestamp.
const log = stampedLog()
const logError = stampedError()

/** Env errors name variables only, never values. */
function envMessage(error: unknown): string {
  return error instanceof Error &&
    /^(Invalid environment variables|[A-Z_]+ is not set)/.test(error.message)
    ? error.message
    : 'Configuration error (details hidden)'
}

function limit(env: Env, name: 'STORAGE_LIMIT_MB' | 'PLAID_ITEM_LIMIT') {
  const raw = env[name]
  const value = parsePositiveInt(raw)
  if (raw !== undefined && raw.trim() !== '' && value === undefined) {
    log(`Check: ${name} ignored (not a positive whole number)`)
  }
  return value
}

async function main(): Promise<number> {
  if (withoutForce(process.argv.slice(2)).length > 0) {
    logError('Usage: alerts:check-stale [--force]')
    return 2
  }
  let env: Env
  try {
    env = loadEnv()
  } catch (error) {
    logError(envMessage(error))
    return 2
  }

  const alerter = createAlerterFromEnv(log)
  const dir = resolveBackupDir(env)
  const kinds = parseExpectedKinds(env.BACKUP_KINDS_EXPECTED)
  if (kinds.ignored) {
    log('Check: BACKUP_KINDS_EXPECTED ignored (use db, tokens, or db,tokens)')
  }

  let databaseUrl: string | undefined
  try {
    databaseUrl = requireDatabaseUrl(env)
  } catch {
    databaseUrl = undefined
  }
  const handle = databaseUrl
    ? createDb(databaseUrl, { connectionTimeoutMillis: 30_000 })
    : undefined
  // An idle connection dropped by the server must not crash the run.
  handle?.pool.on('error', () => {})

  const db = handle && createStaleCheckDb(handle.db)

  try {
    const result = await runStaleCheck({
      now: new Date(),
      timeZone: env.APP_TIMEZONE,
      listBackups: (kind) => listBackups(dir, kind),
      expectedKinds: kinds.expected,
      offsiteEnabled: isOffsiteEnabled(env),
      db,
      limits: {
        storageMb: limit(env, 'STORAGE_LIMIT_MB'),
        plaidItems: limit(env, 'PLAID_ITEM_LIMIT'),
      },
      alerter,
      log,
    })
    if (result.raised.length > 0) return 1
    return result.skippedDatabase ? 2 : 0
  } finally {
    await handle?.pool.end().catch(() => {})
  }
}

// The guard comes first: a skipped run does nothing else (see runnerGuard.ts).
runGuarded(main, { log, logError }).then(
  (code) => {
    process.exitCode = code
  },
  () => {
    // Never print the error itself: it can carry secrets or data.
    logError('alerts:check-stale failed unexpectedly (details hidden)')
    process.exitCode = 2
  },
)
