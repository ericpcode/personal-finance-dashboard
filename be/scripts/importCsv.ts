/**
 * Backfill one credit card account from a bank CSV. Run by the owner:
 *
 *   npm run import:csv -- <file> <account-uuid> [--apply] [--cutoff YYYY-MM-DD]
 *
 * Dry run unless --apply. Needs DATABASE_URL. Prints fixed text and counts
 * only: never a description, amount, date from the file, card number, id or
 * path. See docs/IMPORT.md and src/jobs/importCsv.ts.
 */
import { readFile, stat } from 'node:fs/promises'
import { loadEnv, requireDatabaseUrl } from '../src/config/env.js'
import { createDb } from '../src/db/client.js'
import { capitalOneCard } from '../src/imports/capitalOneCard.js'
import { MAX_BYTES, parseArgs, USAGE } from '../src/jobs/importCsvArgs.js'
import {
  formatBackfillSummary,
  formatImportSummary,
  formatInvalid,
  ImportRefusal,
  runCategoryBackfill,
  runCsvImport,
} from '../src/jobs/importCsv.js'
import { SafeError } from './plaidTokenLoader.js'

async function main(): Promise<number> {
  // Arguments are checked before the file, the environment or the database.
  const args = parseArgs(process.argv.slice(2))
  if (!args) throw new SafeError(USAGE)

  let text: string
  try {
    if ((await stat(args.file)).size > MAX_BYTES) {
      throw new SafeError('The file is too large')
    }
    text = await readFile(args.file, 'utf8')
  } catch (error) {
    if (error instanceof SafeError) throw error
    throw new SafeError('The file could not be read')
  }

  requireDatabaseUrl(loadEnv())
  const { db, pool } = createDb()
  try {
    const options = {
      db,
      format: capitalOneCard,
      text,
      accountId: args.accountId,
      apply: args.apply,
      cutoff: args.cutoff,
    }
    const lines = args.backfillCategories
      ? formatBackfillSummary(await runCategoryBackfill(options))
      : formatImportSummary(await runCsvImport(options))
    for (const line of lines) console.log(line)
    return 0
  } catch (error) {
    if (error instanceof ImportRefusal) {
      console.error(error.message)
      if (error.invalid) console.error(formatInvalid(error.invalid))
      return 1
    }
    throw error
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
      known ? (error as Error).message : 'Import failed (details hidden)',
    )
    process.exitCode = 1
  },
)
