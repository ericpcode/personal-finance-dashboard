/**
 * Capital One credit card CSV:
 *   Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit
 *
 * - The date used is the Posted Date: the Plaid sync stores Plaid's `date`,
 *   which is the posting date for a posted transaction.
 * - The bank's own Category column is mapped to a Plaid category by a fixed
 *   table (CAPITAL_ONE_CATEGORIES). Unknown names and "Payment/Credit" map to
 *   null: Capital One uses that one for card payments AND merchant refunds, so
 *   a transfer-like code would make refunds look like transfers. The category
 *   is not part of the dedupe key.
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

/**
 * Capital One category name -> Plaid "PRIMARY > DETAILED" (the form the Plaid
 * sync stores). Every code is in Plaid's personal finance taxonomy. None is a
 * TRANSFER_*, LOAN_PAYMENTS_* or INCOME_* code (a test enforces that).
 */
export const CAPITAL_ONE_CATEGORIES: Readonly<Record<string, string>> = {
  Dining: 'FOOD_AND_DRINK > FOOD_AND_DRINK_RESTAURANT',
  Merchandise:
    'GENERAL_MERCHANDISE > GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE',
  'Gas/Automotive': 'TRANSPORTATION > TRANSPORTATION_GAS',
  Airfare: 'TRAVEL > TRAVEL_FLIGHTS',
  'Other Travel': 'TRAVEL > TRAVEL_OTHER_TRAVEL',
  'Car Rental': 'TRAVEL > TRAVEL_RENTAL_CARS',
  'Health Care': 'MEDICAL > MEDICAL_OTHER_MEDICAL',
  Internet: 'RENT_AND_UTILITIES > RENT_AND_UTILITIES_INTERNET_AND_CABLE',
  Entertainment: 'ENTERTAINMENT > ENTERTAINMENT_OTHER_ENTERTAINMENT',
  'Fee/Interest Charge': 'BANK_FEES > BANK_FEES_INTEREST_CHARGE',
  'Other Services':
    'GENERAL_SERVICES > GENERAL_SERVICES_OTHER_GENERAL_SERVICES',
}

/** The Plaid category for a Capital One category name, or null. */
export function mapCapitalOneCategory(name: string): string | null {
  const key = name.trim()
  return Object.hasOwn(CAPITAL_ONE_CATEGORIES, key)
    ? CAPITAL_ONE_CATEGORIES[key]!
    : null
}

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
    const [, posted, cardNo, description, category, debit, credit] = fields as [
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
      plaidCategory: mapCapitalOneCategory(category),
      cardLast4: card,
    }
    return { ok: true, row }
  },
}
