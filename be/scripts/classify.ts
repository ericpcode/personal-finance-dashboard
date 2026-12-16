/**
 * Classify transactions: transfer pairs, default flow types, Plaid
 * categories, and category rules. Run by the owner:
 *
 *   npm run classify:run [-- --dry-run]
 *
 * Needs DATABASE_URL. Prints counts only, never descriptions, merchants,
 * amounts, or ids. Running it twice changes nothing the second time.
 * See src/jobs/classify.ts and src/finance/classify.ts.
 */
import { loadEnv, requireDatabaseUrl } from '../src/config/env.js'
import { createDb } from '../src/db/client.js'
import {
  formatClassifySummary,
  runClassification,
} from '../src/jobs/classify.js'
import { SafeError } from './plaidTokenLoader.js'

async function main(): Promise<number> {
  const args = process.argv.slice(2)
  if (args.some((a) => a !== '--dry-run')) {
    throw new SafeError('Usage: classify:run [--dry-run]')
  }
  const dryRun = args.includes('--dry-run')

  // Env errors name variables only, never values.
  requireDatabaseUrl(loadEnv())
  const { db, pool } = createDb()
  try {
    const summary = await runClassification({ db, dryRun })
    for (const line of formatClassifySummary(summary, dryRun)) {
      console.log(line)
    }
    return 0
  } finally {
    await pool.end()
  }
}

main().then(
  (code) => {
    process.exitCode = code
  },
  (error: unknown) => {
    // Only messages known to be free of data are printed.
    const known =
      error instanceof SafeError ||
      (error instanceof Error &&
        /^(Invalid environment variables|[A-Z_]+ is not set)/.test(
          error.message,
        ))
    console.error(
      known
        ? (error as Error).message
        : 'Classification failed (details hidden)',
    )
    process.exitCode = 1
  },
)
