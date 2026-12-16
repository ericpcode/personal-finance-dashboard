/**
 * Core of the local Plaid token loader (see importPlaidTokens.ts for the CLI).
 *
 * Reads one JSON file per Plaid connection from a directory outside the repo,
 * validates it, and inserts an encrypted plaid_items row. Existing
 * plaid_item_ids are skipped, never overwritten.
 *
 * OUTPUT RULE: the only things ever written to `log` are the label, a status
 * word, field names, and counts. Never the access token, item ID, payload,
 * key, file contents, or a caught error's message (JSON.parse and driver
 * errors can echo input values).
 */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { and, asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Database } from '../src/db/client.js'
import { institutions, plaidItems } from '../src/db/schema.js'

/** Shape of one token file. Extra fields are ignored. */
export const tokenFileSchema = z.object({
  label: z.string().trim().min(1),
  item_id: z.string().trim().min(1),
  access_token: z.string().trim().min(1),
  saved: z.string().min(1),
})

export type FileStatus =
  'inserted' | 'skipped' | 'invalid' | 'would insert' | 'would skip'

export interface LoaderOptions {
  /** Directory of *.json token files. */
  dir: string
  db: Database
  /** encryptToken from security/tokenCrypto.ts (aad = item_id). */
  encrypt: (plaintext: string, aad: string) => string
  /** Validate and check for existing items, but write nothing. */
  dryRun: boolean
  /** Receives safe output lines only. */
  log: (line: string) => void
}

export interface LoaderSummary {
  inserted: number
  skipped: number
  invalid: number
}

/**
 * An error whose message is known to hold no secrets, so the CLI may print
 * it. Anything else is reported with a fixed message.
 */
export class SafeError extends Error {}

/** Label to print for a file: its label if it has a usable one. */
function displayLabel(raw: unknown, index: number): string {
  if (raw && typeof raw === 'object' && 'label' in raw) {
    const label = (raw as { label: unknown }).label
    if (typeof label === 'string' && label.trim()) return label.trim()
  }
  return `(file #${index + 1}, no label)`
}

/** Field names only, never values. */
function invalidFields(error: z.ZodError): string {
  const names = [...new Set(error.issues.map((i) => i.path.join('.')))]
  return names.filter(Boolean).join(', ') || 'not an object'
}

async function listTokenFiles(dir: string): Promise<string[]> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    throw new SafeError('Token directory not found or not readable')
  }
  return entries
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.json'))
    .map((e) => path.join(dir, e.name))
    .sort()
}

async function itemExists(db: Database, plaidItemId: string) {
  const [row] = await db
    .select({ id: plaidItems.id })
    .from(plaidItems)
    .where(eq(plaidItems.plaidItemId, plaidItemId))
    .limit(1)
  return row !== undefined
}

/** Signals a lost insert race so the transaction rolls back. */
class AlreadyExists extends Error {}

/**
 * Insert the item, creating its institution if needed, in one transaction so
 * a skipped item never leaves a new institution behind.
 */
async function insertItem(
  db: Database,
  label: string,
  plaidItemId: string,
  accessTokenEncrypted: string,
): Promise<'inserted' | 'skipped'> {
  try {
    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: institutions.id })
        .from(institutions)
        .where(
          and(eq(institutions.name, label), eq(institutions.source, 'plaid')),
        )
        .orderBy(asc(institutions.createdAt))
        .limit(1)
      let institutionId = existing?.id
      if (!institutionId) {
        const [created] = await tx
          .insert(institutions)
          .values({ name: label, source: 'plaid' })
          .returning({ id: institutions.id })
        institutionId = created?.id
      }
      if (!institutionId) throw new Error('institution insert failed')

      const inserted = await tx
        .insert(plaidItems)
        .values({
          institutionId,
          plaidItemId,
          accessTokenEncrypted,
          status: 'active',
        })
        .onConflictDoNothing({ target: plaidItems.plaidItemId })
        .returning({ id: plaidItems.id })
      if (inserted.length === 0) throw new AlreadyExists()
    })
    return 'inserted'
  } catch (error) {
    if (error instanceof AlreadyExists) return 'skipped'
    throw error
  }
}

/** Load every *.json file in options.dir. Returns the counts. */
export async function loadPlaidTokens(
  options: LoaderOptions,
): Promise<LoaderSummary> {
  const { dir, db, encrypt, dryRun, log } = options
  const files = await listTokenFiles(dir)
  const summary: LoaderSummary = { inserted: 0, skipped: 0, invalid: 0 }
  // Catches the same item_id twice in one directory during a dry run.
  const seen = new Set<string>()

  for (const [index, file] of files.entries()) {
    let raw: unknown
    try {
      raw = JSON.parse(await readFile(file, 'utf8'))
    } catch {
      // The parse error message can quote file contents: don't print it.
      summary.invalid++
      log(`(file #${index + 1}): invalid (not readable JSON)`)
      continue
    }

    const label = displayLabel(raw, index)
    const parsed = tokenFileSchema.safeParse(raw)
    if (!parsed.success) {
      summary.invalid++
      log(`${label}: invalid (${invalidFields(parsed.error)})`)
      continue
    }
    const { item_id: plaidItemId, access_token: accessToken } = parsed.data

    let status: FileStatus
    try {
      if (seen.has(plaidItemId) || (await itemExists(db, plaidItemId))) {
        status = dryRun ? 'would skip' : 'skipped'
      } else if (dryRun) {
        status = 'would insert'
      } else {
        status = await insertItem(
          db,
          parsed.data.label,
          plaidItemId,
          encrypt(accessToken, plaidItemId),
        )
      }
    } catch {
      // Driver and Drizzle errors can include query parameters.
      throw new SafeError(`Database error while loading ${label}; stopped`)
    }
    seen.add(plaidItemId)

    if (status === 'inserted' || status === 'would insert') summary.inserted++
    else summary.skipped++
    log(`${label}: ${status}`)
  }

  const prefix = dryRun ? 'Dry run, nothing written' : 'Done'
  const verb = dryRun ? 'would insert' : 'inserted'
  const skipVerb = dryRun ? 'would skip' : 'skipped'
  log(
    `${prefix}: ${summary.inserted} ${verb}, ${summary.skipped} ${skipVerb}, ${summary.invalid} invalid`,
  )
  return summary
}

/**
 * Token directory: PLAID_TOKENS_DIR, else %LOCALAPPDATA%\plaid-tokens.
 * Pure: reads only the env object it is given.
 */
export function resolveTokensDir(env: NodeJS.ProcessEnv): string {
  if (env.PLAID_TOKENS_DIR) return env.PLAID_TOKENS_DIR
  if (env.LOCALAPPDATA) return path.join(env.LOCALAPPDATA, 'plaid-tokens')
  throw new SafeError('Set PLAID_TOKENS_DIR (LOCALAPPDATA is not set)')
}
