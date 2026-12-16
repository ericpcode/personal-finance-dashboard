/**
 * Load Plaid access tokens from local JSON files into plaid_items, encrypted.
 * Run by the owner only:
 *
 *   npm run import:plaid-tokens [-- --dry-run]
 *
 * Needs DATABASE_URL and (unless --dry-run) TOKEN_ENCRYPTION_KEY in the
 * environment. Reads PLAID_TOKENS_DIR, or %LOCALAPPDATA%\plaid-tokens.
 * Prints only labels, statuses, and counts. See plaidTokenLoader.ts.
 */
import { loadEnv, requireTokenEncryptionKey } from '../src/config/env.js'
import { createDb } from '../src/db/client.js'
import { encryptToken } from '../src/security/tokenCrypto.js'
import {
  loadPlaidTokens,
  resolveTokensDir,
  SafeError,
} from './plaidTokenLoader.js'

async function main(): Promise<number> {
  const args = process.argv.slice(2)
  const unknown = args.filter((a) => a !== '--dry-run')
  if (unknown.length > 0) {
    throw new SafeError('Usage: import:plaid-tokens [--dry-run]')
  }
  const dryRun = args.includes('--dry-run')

  // Env errors name variables only, never values.
  const env = loadEnv()
  // Fail before touching the database if writes would fail to encrypt.
  if (!dryRun) requireTokenEncryptionKey(env)
  const dir = resolveTokensDir(process.env)

  const { db, pool } = createDb()
  try {
    const summary = await loadPlaidTokens({
      dir,
      db,
      encrypt: encryptToken,
      dryRun,
      log: (line) => console.log(line),
    })
    return summary.invalid > 0 ? 1 : 0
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
      (error instanceof Error &&
        /^(Invalid environment variables|[A-Z_]+ is not set)/.test(
          error.message,
        ))
    console.error(
      known ? (error as Error).message : 'Import failed (details hidden)',
    )
    process.exitCode = 1
  },
)
