/**
 * Pure mapping from Plaid shapes to our schema. No I/O.
 *
 * Money: Plaid sends JSON numbers. They are converted to integer cents and
 * formatted as numeric strings with exactly 2 decimals. Never stored as
 * floats.
 */
import type { Plaid } from 'plaid'

export type AccountTypeValue =
  | 'checking'
  | 'savings'
  | 'credit'
  | 'brokerage'
  | 'retirement'
  | 'crypto'
  | 'other'

/** Plaid decimal number to integer cents. */
export function plaidNumberToCents(value: number): number {
  return Math.round(value * 100)
}

/** Integer cents to a numeric string with exactly 2 decimals ("-0.00" never). */
export function centsToMoneyString(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new Error('Invalid money amount')
  const abs = BigInt(Math.abs(cents))
  const sign = cents < 0 ? '-' : ''
  const whole = abs / 100n
  const frac = (abs % 100n).toString().padStart(2, '0')
  return `${sign}${whole}.${frac}`
}

/** Plaid reports money out as positive; we store money out as negative. */
export function transactionAmount(plaidAmount: number): string {
  return centsToMoneyString(-plaidNumberToCents(plaidAmount))
}

/**
 * Plaid reports credit and loan balances as positive amounts owed; we store
 * debt as negative. Other account types are stored as reported.
 */
export function balanceAmount(plaidType: string, current: number): string {
  const cents = plaidNumberToCents(current)
  const isDebt = plaidType === 'credit' || plaidType === 'loan'
  return centsToMoneyString(isDebt ? -cents : cents)
}

const RETIREMENT_SUBTYPES = new Set([
  '401a',
  '401k',
  '403b',
  '457b',
  'ira',
  'roth',
  'roth 401k',
  'sep ira',
  'simple ira',
  'sarsep',
  'keogh',
  'pension',
  'retirement',
  'profit sharing plan',
  'thrift savings plan',
  'non-taxable brokerage account',
])

const SAVINGS_SUBTYPES = new Set(['savings', 'money market', 'cd', 'hsa'])

/** Map Plaid type/subtype to our account_type enum. Unknown maps to other. */
export function mapAccountType(
  type: string,
  subtype: string | null | undefined,
): AccountTypeValue {
  const sub = (subtype ?? '').toLowerCase()
  switch (type) {
    case 'depository':
      return SAVINGS_SUBTYPES.has(sub) ? 'savings' : 'checking'
    case 'credit':
      return 'credit'
    case 'investment':
    case 'brokerage':
      if (sub === 'crypto exchange') return 'crypto'
      if (RETIREMENT_SUBTYPES.has(sub)) return 'retirement'
      return 'brokerage'
    default:
      return 'other'
  }
}

/** Last four digits from a mask, or null unless it is exactly 4 digits. */
export function lastFour(mask: string | null | undefined): string | null {
  return mask && /^[0-9]{4}$/.test(mask) ? mask : null
}

export interface MappedTransaction {
  externalId: string
  plaidAccountId: string
  date: string
  amount: string
  description: string
  merchant: string | null
  plaidCategory: string | null
  pending: boolean
  flowType: 'income' | 'expense'
}

/** Map one Plaid transaction. Category and transfer logic come later. */
export function mapTransaction(t: Plaid.Transaction): MappedTransaction {
  const pfc = t.personal_finance_category
  return {
    externalId: t.transaction_id,
    plaidAccountId: t.account_id,
    date: t.date,
    amount: transactionAmount(t.amount),
    description: t.name,
    merchant: t.merchant_name ?? null,
    plaidCategory: pfc ? `${pfc.primary} > ${pfc.detailed}` : null,
    pending: t.pending,
    flowType: pfc?.primary === 'INCOME' ? 'income' : 'expense',
  }
}
