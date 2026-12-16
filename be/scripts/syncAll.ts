/**
 * Full unattended data refresh: Plaid sync (transactions and investments),
 * then classification. Run by the owner, by hand or on a schedule:
 *
 *   npm run sync:all
 *
 * Needs DATABASE_URL, TOKEN_ENCRYPTION_KEY, PLAID_CLIENT_ID, PLAID_SECRET,
 * and PLAID_ENV; the Discord alert settings are optional (docs/ALERTS.md).
 * Exit codes: 0 success, 1 partial failure, 2 hard failure. Prints counts
 * only. See src/jobs/syncAll.ts.
 */
import {
  type Env,
  loadEnv,
  requireDatabaseUrl,
  requirePlaidConfig,
  requireTokenEncryptionKey,
} from '../src/config/env.js'
import { createAlerterFromEnv } from '../src/alerts/alerter.js'
import { createDb } from '../src/db/client.js'
import { stampedError, stampedLog } from '../src/logging/timestamp.js'
import { runGuarded, withoutForce } from '../src/jobs/runnerGuard.js'
import { EXIT_MEANINGS, runSyncAll } from '../src/jobs/syncAll.js'
import { createPlaidClient } from '../src/plaid/client.js'
import { decryptToken } from '../src/security/tokenCrypto.js'

// This job's output goes to a log file: every line gets a UTC timestamp.
const log = stampedLog()
const logError = stampedError()

// Built from process.env on its own (not from loadEnv), so an alert can still
// go out when some other setting is what stopped the run.
const alerter = createAlerterFromEnv(log)

function hardFailure(): number {
  log(`Exit 2: ${EXIT_MEANINGS[2]}`)
  return 2
}

/** Env errors name variables only, never values. */
function envMessage(error: unknown): string {
  return error instanceof Error &&
    /^(Invalid environment variables|[A-Z_]+ is not set)/.test(error.message)
    ? error.message
    : 'Configuration error (details hidden)'
}

async function main(): Promise<number> {
  if (withoutForce(process.argv.slice(2)).length > 0) {
    logError('Usage: sync:all [--force]')
    return hardFailure()
  }

  let env: Env
  try {
    env = loadEnv()
  } catch (error) {
    logError(envMessage(error))
    await alerter.raise('sync_total_failure')
    return hardFailure()
  }

  let databaseUrl: string
  let plaidConfig: ReturnType<typeof requirePlaidConfig>
  try {
    databaseUrl = requireDatabaseUrl(env)
    plaidConfig = requirePlaidConfig(env)
    requireTokenEncryptionKey(env)
  } catch (error) {
    logError(envMessage(error))
    await alerter.raise('sync_total_failure')
    return hardFailure()
  }

  // Fail fast when the database is unreachable instead of waiting on TCP.
  const { db, pool } = createDb(databaseUrl, {
    connectionTimeoutMillis: 30_000,
  })
  // An idle connection dropped by the server must not crash the run.
  pool.on('error', () => {})
  try {
    const result = await runSyncAll({
      db,
      pool,
      plaid: createPlaidClient(plaidConfig),
      decrypt: decryptToken,
      log,
      alerter,
      timeZone: env.APP_TIMEZONE,
    })
    return result.exitCode
  } finally {
    await pool.end().catch(() => {})
  }
}

// The guard comes first: a skipped run does nothing else (see runnerGuard.ts).
runGuarded(main, { log, logError }).then(
  (code) => {
    process.exitCode = code
  },
  () => {
    // Never print the error itself: it can carry secrets or data.
    logError('sync:all failed unexpectedly (details hidden)')
    process.exitCode = hardFailure()
    return alerter.raise('sync_total_failure').then(
      () => undefined,
      () => undefined,
    )
  },
)
