/**
 * Import one bank CSV into one account (see scripts/importCsv.ts).
 *
 * Dry run by default: everything is read and counted, nothing is written. With
 * apply, all writes (the batch row and every transaction) happen in ONE
 * database transaction, so it is all or nothing.
 *
 * Every message and count here is fixed text or a number. No description,
 * amount, date from the file, card number or path ever leaves this module.
 */
import { and, eq, isNull, min, sql } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { accounts, importBatches, transactions } from '../db/schema.js'
import { defaultFlowType } from '../finance/classify.js'
import { dedupeKeys } from '../imports/dedupe.js'
import { CsvSyntaxError, parseCsv } from '../imports/csv.js'
import type {
  ImportFormat,
  InvalidReason,
  ParsedRow,
} from '../imports/formats.js'

/** A refusal with a fixed, content-free message. */
export class ImportRefusal extends Error {
  constructor(
    message: string,
    readonly invalid?: Record<InvalidReason, number>,
  ) {
    super(message)
  }
}

export const MESSAGES = {
  notCsv: 'The file is not valid CSV',
  badHeader: 'The header line is not the expected format',
  noAccount: 'No account matches that id',
  notCard: 'That account is not a credit card',
  noLast4: 'That account has no last four digits to check against',
  severalCards: 'The file has more than one card number: nothing imported',
  cardMismatch: 'The card number in the file does not match that account',
  needCutoff: 'That account has no Plaid transactions, so --cutoff is required',
  invalidRows: 'Some rows are invalid: nothing imported',
} as const

export interface ImportOptions {
  db: Database
  format: ImportFormat
  /** The file's text. */
  text: string
  accountId: string
  /** Write the rows. Without it nothing is written. */
  apply: boolean
  /** YYYY-MM-DD; can only lower the cutoff. Required with no Plaid rows. */
  cutoff?: string
}

export interface ImportSummary {
  rowsRead: number
  /** Dated on or after the cutoff. */
  skippedCutoff: number
  /** Already imported earlier (same dedupe key). */
  alreadyImported: number
  /** New rows: would be imported (dry run) or were imported (apply). */
  toImport: number
  imported: number
  /** Rows are imported only if dated strictly before this day. */
  cutoff: string
  /** Rows to import per YYYY-MM, in order. */
  perMonth: [string, number][]
  applied: boolean
}

const BATCH_SIZE = 500

function emptyInvalid(): Record<InvalidReason, number> {
  return { columns: 0, date: 0, amount: 0, description: 0, card: 0 }
}

interface Prepared {
  parsed: ParsedRow[]
  keys: string[]
  cutoff: string
}

/**
 * The checks and the cutoff shared by the import and the category backfill:
 * parse, header, account, every row valid, one matching card, cutoff, keys.
 * Keys follow the whole file, so they do not depend on the cutoff or on any
 * column other than date, amount and description.
 */
async function prepare(
  options: Pick<
    ImportOptions,
    'db' | 'format' | 'text' | 'accountId' | 'cutoff'
  >,
): Promise<Prepared> {
  const { db, format, accountId } = options

  let table: string[][]
  try {
    table = parseCsv(options.text)
  } catch (error) {
    if (error instanceof CsvSyntaxError) {
      throw new ImportRefusal(MESSAGES.notCsv)
    }
    throw error
  }
  const header = table[0]
  if (
    !header ||
    header.length !== format.header.length ||
    header.some((h, i) => h !== format.header[i])
  ) {
    throw new ImportRefusal(MESSAGES.badHeader)
  }

  const [account] = await db
    .select({ type: accounts.type, last4: accounts.last4 })
    .from(accounts)
    .where(eq(accounts.id, accountId))
  if (!account) throw new ImportRefusal(MESSAGES.noAccount)
  if (account.type !== 'credit') throw new ImportRefusal(MESSAGES.notCard)
  if (!account.last4) throw new ImportRefusal(MESSAGES.noLast4)

  // Every row must be valid, or nothing is imported.
  const invalid = emptyInvalid()
  const parsed = []
  for (const fields of table.slice(1)) {
    const result = format.parseRow(fields)
    if (result.ok) parsed.push(result.row)
    else invalid[result.reason] += 1
  }
  if (Object.values(invalid).some((n) => n > 0)) {
    throw new ImportRefusal(MESSAGES.invalidRows, invalid)
  }

  const cards = new Set(parsed.map((r) => r.cardLast4))
  if (cards.size > 1) throw new ImportRefusal(MESSAGES.severalCards)
  if (cards.size === 1 && !cards.has(account.last4)) {
    throw new ImportRefusal(MESSAGES.cardMismatch)
  }

  // The cutoff: the earliest Plaid row for the account; --cutoff can only
  // lower it. CSV rows already imported do not count, so a corrected file can
  // still fill a gap, and a re-run is a no-op through the dedupe key.
  const [earliest] = await db
    .select({ date: min(transactions.date) })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        eq(transactions.source, 'plaid'),
      ),
    )
  const plaidDate = earliest?.date ?? null
  let cutoff: string
  if (plaidDate === null) {
    if (!options.cutoff) throw new ImportRefusal(MESSAGES.needCutoff)
    cutoff = options.cutoff
  } else {
    cutoff =
      options.cutoff && options.cutoff < plaidDate ? options.cutoff : plaidDate
  }

  return { parsed, keys: dedupeKeys(accountId, parsed), cutoff }
}

export async function runCsvImport(
  options: ImportOptions,
): Promise<ImportSummary> {
  const { db, format, accountId } = options
  const { parsed, keys, cutoff } = await prepare(options)
  const before = parsed
    .map((row, i) => ({ row, key: keys[i]! }))
    .filter((r) => r.row.date < cutoff)

  const loadExisting = async (conn: Pick<Database, 'select'>) =>
    new Set(
      (
        await conn
          .select({ key: transactions.dedupeKey })
          .from(transactions)
          .where(
            and(
              eq(transactions.accountId, accountId),
              eq(transactions.source, 'csv'),
            ),
          )
      ).map((r) => r.key),
    )

  const existing = await loadExisting(db)
  const fresh = before.filter((r) => !existing.has(r.key))

  const summary: ImportSummary = {
    rowsRead: parsed.length,
    skippedCutoff: parsed.length - before.length,
    alreadyImported: before.length - fresh.length,
    toImport: fresh.length,
    imported: 0,
    cutoff,
    perMonth: monthCounts(fresh.map((r) => r.row.date)),
    applied: options.apply,
  }
  if (!options.apply || fresh.length === 0) return summary

  summary.imported = await db.transaction(async (tx) => {
    // One import per account at a time.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`import-csv:${accountId}`}))`,
    )
    const taken = await loadExisting(tx)
    const rows = fresh.filter((r) => !taken.has(r.key))
    if (rows.length === 0) return 0

    const [batch] = await tx
      .insert(importBatches)
      .values({
        sourceName: format.name,
        rowCount: rows.length,
        status: 'complete',
      })
      .returning({ id: importBatches.id })
    if (!batch) throw new Error('import batch not created')

    let inserted = 0
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const chunk = rows.slice(i, i + BATCH_SIZE)
      const result = await tx
        .insert(transactions)
        .values(
          chunk.map(({ row, key }) => ({
            accountId,
            date: row.date,
            amount: row.amount,
            description: row.description,
            merchant: null,
            plaidCategory: row.plaidCategory,
            pending: false,
            source: 'csv' as const,
            externalId: null,
            dedupeKey: key,
            // The same default the classifier uses; it re-checks on its next run.
            flowType: defaultFlowType(
              {
                description: row.description,
                merchant: null,
                plaidCategory: row.plaidCategory,
              },
              row.cents,
            ),
            importBatchId: batch.id,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: transactions.id })
      inserted += result.length
    }
    if (inserted !== rows.length) {
      await tx
        .update(importBatches)
        .set({ rowCount: inserted, updatedAt: new Date() })
        .where(eq(importBatches.id, batch.id))
    }
    return inserted
  })
  return summary
}

/** Rows per YYYY-MM, oldest month first. */
export function monthCounts(dates: readonly string[]): [string, number][] {
  const counts = new Map<string, number>()
  for (const d of dates) {
    const month = d.slice(0, 7)
    counts.set(month, (counts.get(month) ?? 0) + 1)
  }
  return [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
}

/** Output lines: counts, the cutoff day and per-month counts only. */
export function formatImportSummary(s: ImportSummary): string[] {
  const lines = [
    s.applied ? 'Applied.' : 'Dry run, nothing written. Add --apply to import.',
    `Rows read: ${s.rowsRead}`,
    `Skipped, on or after the cutoff: ${s.skippedCutoff}`,
    `Already imported: ${s.alreadyImported}`,
    s.applied ? `Imported: ${s.imported}` : `To import: ${s.toImport}`,
  ]
  if (!s.applied) {
    lines.push(`Cutoff: rows before ${s.cutoff}`)
    for (const [month, n] of s.perMonth) lines.push(`  ${month}: ${n}`)
  }
  return lines
}

export function formatInvalid(invalid: Record<InvalidReason, number>): string {
  const total = Object.values(invalid).reduce((a, b) => a + b, 0)
  return `Invalid rows: ${total} (wrong column count ${invalid.columns}, date ${invalid.date}, amount ${invalid.amount}, description ${invalid.description}, card ${invalid.card})`
}

export interface BackfillOptions {
  db: Database
  format: ImportFormat
  text: string
  accountId: string
  /** Write the updates. Without it nothing is written. */
  apply: boolean
  cutoff?: string
}

export interface BackfillSummary {
  rowsRead: number
  /** Dated on or after the cutoff: never imported, so not looked for. */
  skippedCutoff: number
  /** File rows matched to an imported row of this account. */
  matched: number
  /** Rows set (apply) or that would be set (dry run). */
  updated: number
  /** Matched rows whose bank category has no mapping: left as they are. */
  noMapping: number
  /** Matched rows that already had a plaid_category: never overwritten. */
  alreadyCategorized: number
  /** Rows before the cutoff with no imported row in the database. */
  notFound: number
  applied: boolean
}

/**
 * Fill plaid_category on rows of this account already imported from a CSV.
 * Only rows with source 'csv' and a null plaid_category are looked at; each is
 * matched to a file row by dedupe key, and ONLY plaid_category is set (never
 * the date, amount, description, category, flow type or anything else). It
 * never inserts. The same checks and cutoff as the import apply.
 */
export async function runCategoryBackfill(
  options: BackfillOptions,
): Promise<BackfillSummary> {
  const { db, accountId } = options
  const { parsed, keys, cutoff } = await prepare(options)

  // Keys are unique per file row (identical rows get an occurrence index).
  const byKey = new Map<string, ParsedRow>()
  let skippedCutoff = 0
  parsed.forEach((row, i) => {
    if (row.date >= cutoff) skippedCutoff += 1
    else byKey.set(keys[i]!, row)
  })

  const loadMissing = async (conn: Pick<Database, 'select'>) =>
    conn
      .select({ id: transactions.id, key: transactions.dedupeKey })
      .from(transactions)
      .where(
        and(
          eq(transactions.accountId, accountId),
          eq(transactions.source, 'csv'),
          isNull(transactions.plaidCategory),
        ),
      )

  const plan = (rows: { id: string; key: string | null }[]) => {
    const updates: { id: string; plaidCategory: string }[] = []
    let noMapping = 0
    for (const r of rows) {
      const row = r.key ? byKey.get(r.key) : undefined
      if (!row) continue
      if (row.plaidCategory) {
        updates.push({ id: r.id, plaidCategory: row.plaidCategory })
      } else noMapping += 1
    }
    return { updates, noMapping }
  }

  const all = await db
    .select({ key: transactions.dedupeKey })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        eq(transactions.source, 'csv'),
      ),
    )
  const stored = new Set(all.map((r) => r.key))
  let notFound = 0
  for (const key of byKey.keys()) if (!stored.has(key)) notFound += 1

  const { updates, noMapping } = plan(await loadMissing(db))
  const summary: BackfillSummary = {
    rowsRead: parsed.length,
    skippedCutoff,
    matched: byKey.size - notFound,
    updated: updates.length,
    noMapping,
    alreadyCategorized: byKey.size - notFound - updates.length - noMapping,
    notFound,
    applied: options.apply,
  }
  if (!options.apply || updates.length === 0) return summary

  summary.updated = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`import-csv:${accountId}`}))`,
    )
    // Look again under the lock: another run may have filled some.
    const again = plan(await loadMissing(tx)).updates
    let done = 0
    for (const u of again) {
      const result = await tx
        .update(transactions)
        .set({ plaidCategory: u.plaidCategory })
        .where(
          and(eq(transactions.id, u.id), isNull(transactions.plaidCategory)),
        )
        .returning({ id: transactions.id })
      done += result.length
    }
    return done
  })
  return summary
}

/** Output lines for the backfill: counts only. */
export function formatBackfillSummary(s: BackfillSummary): string[] {
  return [
    s.applied ? 'Applied.' : 'Dry run, nothing written. Add --apply to write.',
    `Rows read: ${s.rowsRead}`,
    `Skipped, on or after the cutoff: ${s.skippedCutoff}`,
    `Matched to imported rows: ${s.matched}`,
    s.applied ? `Updated: ${s.updated}` : `To update: ${s.updated}`,
    `No mapping, left as they are: ${s.noMapping}`,
    `Already had a category, left as they are: ${s.alreadyCategorized}`,
    `Not found in the database: ${s.notFound}`,
  ]
}
