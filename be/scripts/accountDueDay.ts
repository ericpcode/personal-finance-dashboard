/**
 * Set or clear a credit card's payment due day. Run by the owner:
 *
 *   npm run account:due-day -- <account-uuid> <1-31|clear>
 *
 * Needs DATABASE_URL. Prints one fixed line: no ids, names, amounts, or the
 * day. Exit code 0 only when exactly one account was updated.
 * See src/jobs/accountDueDay.ts.
 */
import { loadEnv, requireDatabaseUrl } from '../src/config/env.js'
import { createDb } from '../src/db/client.js'
import {
  describeResult,
  parseDueDayArgs,
  setDueDay,
  USAGE,
} from '../src/jobs/accountDueDay.js'
import { SafeError } from './plaidTokenLoader.js'

async function main(): Promise<number> {
  // Arguments are checked before any environment or database is touched.
  const request = parseDueDayArgs(process.argv.slice(2))
  if (!request) throw new SafeError(USAGE)

  requireDatabaseUrl(loadEnv())
  const { db, pool } = createDb()
  try {
    const result = await setDueDay(db, request)
    console.log(describeResult(result))
    return result === 'set' || result === 'cleared' ? 0 : 1
  } finally {
    await pool.end()
  }
}

main().then(
  (code) => {
    process.exitCode = code
  },
  (error: unknown) => {
    const known =
      error instanceof SafeError ||
      (error instanceof Error &&
        /^(Invalid environment variables|[A-Z_]+ is not set)/.test(
          error.message,
        ))
    console.error(
      known ? (error as Error).message : 'Could not update the account',
    )
    process.exitCode = 1
  },
)
