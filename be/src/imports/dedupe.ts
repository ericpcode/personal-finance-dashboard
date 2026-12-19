/**
 * The dedupe key of an imported row: a hash of the account, the date, the
 * amount in cents, the normalized description, and the row's occurrence index
 * among identical rows in the file. Deterministic, so importing the same file
 * (or an overlapping one) twice yields the same keys. The "csv:v1:" prefix
 * versions the format.
 */
import { createHash } from 'node:crypto'

/** Trim, collapse runs of white space, upper-case. */
export function normalizeDescription(description: string): string {
  return description.trim().replace(/\s+/g, ' ').toUpperCase()
}

export function dedupeKey(
  accountId: string,
  date: string,
  cents: number,
  description: string,
  occurrence: number,
): string {
  const text = [
    accountId,
    date,
    String(cents),
    normalizeDescription(description),
    String(occurrence),
  ].join('|')
  return `csv:v1:${createHash('sha256').update(text).digest('hex')}`
}

/**
 * Keys for rows in file order. Identical rows (same date, amount and
 * normalized description) get occurrence 0, 1, 2, ... in the order they
 * appear, so two real purchases that look the same stay two rows.
 */
export function dedupeKeys(
  accountId: string,
  rows: readonly { date: string; cents: number; description: string }[],
): string[] {
  const seen = new Map<string, number>()
  return rows.map((r) => {
    const base = `${r.date}|${r.cents}|${normalizeDescription(r.description)}`
    const occurrence = seen.get(base) ?? 0
    seen.set(base, occurrence + 1)
    return dedupeKey(accountId, r.date, r.cents, r.description, occurrence)
  })
}
