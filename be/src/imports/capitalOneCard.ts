/**
 * Capital One credit card CSV:
 *   Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit
 *
 * - The date used is the Posted Date: the Plaid sync stores Plaid's `date`,
 *   which is the posting date for a posted transaction.
 * - The bank's own Category column is ignored (a different taxonomy).
 * - Debit is money out (stored negative), Credit is money in (positive).
 *   Exactly one of the two is filled, as a plain decimal.
 */
import { centsToMoneyString, moneyToCents } from '../finance/money.js'
import { isIsoDate } from '../config/time.js'
import type { ImportFormat, InvalidReason, ParsedRow } from './formats.js'

export const CAPITAL_ONE_HEADER = [
  'Transaction Date',
  'Posted Date',
  'Card No.',
  'Description',
  'Category',
  'Debit',
  'Credit',
] as const

/** numeric(14,2) holds up to 999999999999.99. */
const MAX_CENTS = 99_999_999_999_999

/** YYYY-MM-DD or MM/DD/YYYY, a real calendar date; otherwise null. */
export function parseCsvDate(value: string): string | null {
  const text = value.trim()
  let iso: string | null = null
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    iso = text
  } else {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text)
    if (m) iso = `${m[3]}-${m[1]}-${m[2]}`
  }
  return iso !== null && isIsoDate(iso) ? iso : null
}

/** A plain decimal ("12", "12.3", "12.34"): no sign, $, comma or exponent. */
function plainCents(value: string): number | null {
  const text = value.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null
  if (text.replace(/\..*$/, '').length > 12) return null
  const cents = moneyToCents(text)
  return cents <= MAX_CENTS ? cents : null
}

export const capitalOneCard: ImportFormat = {
  name: 'capitalone-card',
  header: CAPITAL_ONE_HEADER,
  parseRow(fields) {
    const fail = (reason: InvalidReason) => ({ ok: false as const, reason })
    if (fields.length !== CAPITAL_ONE_HEADER.length) return fail('columns')
    const [, posted, cardNo, description, , debit, credit] = fields as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ]
    // The transaction date is not stored, but a bad one means a bad row.
    if (parseCsvDate(fields[0]!) === null) return fail('date')
    const date = parseCsvDate(posted)
    if (date === null) return fail('date')

    const card = /^\d{4,}$/.test(cardNo.trim()) ? cardNo.trim().slice(-4) : null
    if (card === null) return fail('card')

    const text = description.trim()
    if (text === '') return fail('description')

    const hasDebit = debit.trim() !== ''
    const hasCredit = credit.trim() !== ''
    if (hasDebit === hasCredit) return fail('amount')
    const cents = plainCents(hasDebit ? debit : credit)
    if (cents === null) return fail('amount')
    const signed = hasDebit ? 0 - cents : cents
    const row: ParsedRow = {
      date,
      amount: centsToMoneyString(signed),
      cents: signed,
      description: text,
      cardLast4: card,
    }
    return { ok: true, row }
  },
}
