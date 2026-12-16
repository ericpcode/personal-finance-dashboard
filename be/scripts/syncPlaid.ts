/**
 * Sync Plaid accounts, balances, and transactions into the database.
 * Run by the owner only:
 *
 *   npm run sync:plaid [-- --item "<institution name>"]
 *                      [--only transactions|investments]
 *
 * Needs DATABASE_URL, TOKEN_ENCRYPTION_KEY, PLAID_CLIENT_ID, PLAID_SECRET,
 * and PLAID_ENV in the environment. Prints only institution names, counts,
 * and Plaid error codes. Accounts and balances always sync; --only picks
 * which of transactions or investments (holdings and trades) to run. See src/plaid/sync.ts.
 */
import {
  loadEnv,
  requirePlaidConfig,
  requireTokenEncryptionKey,
} from '../src/config/env.js'
import { createDb } from '../src/db/client.js'
import { createPlaidClient } from '../src/plaid/client.js'
import {
  PlaidSyncError,
  syncPlaid,
  type SyncProduct,
} from '../src/plaid/sync.js'
import { decryptToken } from '../src/security/tokenCrypto.js'
import { SafeError } from './plaidTokenLoader.js'

const USAGE =
  'Usage: sync:plaid [--item <institution name>] [--only transactions|investments]'

interface Args {
  item?: string
  only?: SyncProduct
}

function parseArgs(args: string[]): Args {
  const out: Args = {}
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i]
    const value = args[i + 1]
    if (!value || value.startsWith('--')) throw new SafeError(USAGE)
    if (flag === '--item' && out.item === undefined) {
      out.item = value
    } else if (
      flag === '--only' &&
      out.only === undefined &&
      (value === 'transactions' || value === 'investments')
    ) {
      out.only = value
    } else {
      throw new SafeError(USAGE)
    }
  }
  return out
}

async function main(): Promise<number> {
  const { item, only } = parseArgs(process.argv.slice(2))

  // Env errors name variables only, never values.
  const env = loadEnv()
  const plaidConfig = requirePlaidConfig(env)
  requireTokenEncryptionKey(env)

  const plaid = createPlaidClient(plaidConfig)
  const { db, pool } = createDb()
  try {
    const summary = await syncPlaid({
      plaid,
      db,
      decrypt: decryptToken,
      onlyInstitution: item,
      only,
      timeZone: env.APP_TIMEZONE,
      log: (line) => console.log(line),
    })
    return summary.failed > 0 ? 1 : 0
  } finally {
    await pool.end()
  }
}

main().then(
  (code) => {
    process.exitCode = code
  },
  (error: unknown) => {
    // Only messages known to be free of secrets are printed.
    const known =
      error instanceof SafeError ||
      error instanceof PlaidSyncError ||
      (error instanceof Error &&
        /^(Invalid environment variables|[A-Z_]+ is not set)/.test(
          error.message,
        ))
    console.error(
      known ? (error as Error).message : 'Sync failed (details hidden)',
    )
    process.exitCode = 1
  },
)
