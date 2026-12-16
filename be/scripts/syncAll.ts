/**
 * Full unattended data refresh: Plaid sync (transactions and investments),
 * then classification. Run by the owner, by hand or on a schedule:
 *
 *   npm run sync:all
 *
 * Needs DATABASE_URL, TOKEN_ENCRYPTION_KEY, PLAID_CLIENT_ID, PLAID_SECRET,
 * and PLAID_ENV; DISCORD_WEBHOOK_URL is optional. Exit codes: 0 success,
 * 1 partial failure, 2 hard failure. Prints counts only. See
 * src/jobs/syncAll.ts.
 */
import {
  type Env,
  loadEnv,
  requireDatabaseUrl,
  requirePlaidConfig,
  requireTokenEncryptionKey,
} from '../src/config/env.js'
import { sendDiscordAlert } from '../src/alerts/discord.js'
import { createDb } from '../src/db/client.js'
import { EXIT_MEANINGS, runSyncAll } from '../src/jobs/syncAll.js'
import { createPlaidClient } from '../src/plaid/client.js'
import { decryptToken } from '../src/security/tokenCrypto.js'

const CONFIG_ALERT =
  'Finance sync failed: configuration error. Nothing was synced.'

const log = (line: string) => console.log(line)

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
  if (process.argv.length > 2) {
    console.error('Usage: sync:all (takes no arguments)')
    return hardFailure()
  }

  let env: Env
  try {
    env = loadEnv()
  } catch (error) {
    // Can't trust any setting, including the webhook: no alert.
    console.error(envMessage(error))
    return hardFailure()
  }
  const webhook = env.DISCORD_WEBHOOK_URL
  const alert = webhook
    ? (message: string) => sendDiscordAlert(webhook, message)
    : undefined

  let databaseUrl: string
  let plaidConfig: ReturnType<typeof requirePlaidConfig>
  try {
    databaseUrl = requireDatabaseUrl(env)
    plaidConfig = requirePlaidConfig(env)
    requireTokenEncryptionKey(env)
  } catch (error) {
    console.error(envMessage(error))
    if (alert) {
      log(
        (await alert(CONFIG_ALERT))
          ? 'Alert: sent'
          : 'Alert: could not be sent (details hidden)',
      )
    }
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
      alert,
      timeZone: env.APP_TIMEZONE,
    })
    return result.exitCode
  } finally {
    await pool.end().catch(() => {})
  }
}

main().then(
  (code) => {
    process.exitCode = code
  },
  () => {
    // Never print the error itself: it can carry secrets or data.
    console.error('sync:all failed unexpectedly (details hidden)')
    process.exitCode = hardFailure()
  },
)
