/**
 * The command line of scripts/importCsv.ts, kept apart so tests can import it
 * without running the script.
 */
import { isIsoDate } from '../config/time.js'

export const USAGE =
  'Usage: import:csv <file> <account-uuid> [--backfill-categories] [--apply] [--cutoff YYYY-MM-DD]'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MAX_BYTES = 20 * 1024 * 1024

export interface Args {
  file: string
  accountId: string
  apply: boolean
  /** Fill plaid_category on rows already imported; never inserts. */
  backfillCategories: boolean
  cutoff?: string
}

/** Parse the command line; null if it is not exactly the usage above. */
export function parseArgs(argv: string[]): Args | null {
  const positional: string[] = []
  let apply = false
  let backfillCategories = false
  let cutoff: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--apply') {
      if (apply) return null
      apply = true
    } else if (arg === '--backfill-categories') {
      if (backfillCategories) return null
      backfillCategories = true
    } else if (arg === '--cutoff') {
      const value = argv[i + 1]
      if (cutoff !== undefined || value === undefined) return null
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !isIsoDate(value)) return null
      cutoff = value
      i += 1
    } else if (arg.startsWith('--')) {
      return null
    } else {
      positional.push(arg)
    }
  }
  if (positional.length !== 2) return null
  const [file, accountId] = positional as [string, string]
  if (!file || !UUID.test(accountId)) return null
  return { file, accountId, apply, backfillCategories, cutoff }
}
