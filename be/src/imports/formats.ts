/**
 * A bank CSV format: its exact header line and how to read one row. Only
 * "capitalone-card" exists; others can be added behind this interface.
 *
 * A parser returns a ParsedRow, or the fixed reason a row is invalid. It never
 * puts file content in the reason.
 */

export type InvalidReason =
  'columns' | 'date' | 'amount' | 'description' | 'card'

export interface ParsedRow {
  /** The date the sync would store: YYYY-MM-DD. */
  date: string
  /** Signed numeric(14,2) text: money out negative, money in positive. */
  amount: string
  /** Signed integer cents of `amount`. */
  cents: number
  description: string
  /**
   * The Plaid category ("PRIMARY > DETAILED") the bank's own category maps
   * to, or null. The classifier turns it into a category.
   */
  plaidCategory: string | null
  /** Last four digits of the card number in the row. */
  cardLast4: string
}

export interface ImportFormat {
  /** Stored as import_batches.source_name. A fixed code, never a file name. */
  readonly name: string
  readonly header: readonly string[]
  parseRow(
    fields: readonly string[],
  ): { ok: true; row: ParsedRow } | { ok: false; reason: InvalidReason }
}
