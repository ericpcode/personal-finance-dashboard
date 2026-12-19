/**
 * Money formatting.
 *
 * The API sends money as decimal strings such as "-12360.00". The frontend
 * never does arithmetic on them (the backend computes every total); it only
 * formats them for display, and this module does that with string operations
 * alone: no parseFloat, no Number(), so large values keep every digit.
 *
 * THE ONE EXCEPTION is sumMoney() at the bottom: an exact sum in BigInt
 * integer cents, used only to build the "Other" bar of the spending chart,
 * because the API returns every category but no rest-of-total. Do not use it
 * for anything else; if a page needs a total, the backend should compute it.
 */

/** The one place the currency symbol lives. */
export const CURRENCY_SYMBOL = '$'

const MONEY = /^(-?)(\d+)(?:\.(\d+))?$/

/** True if the string is a plain decimal such as "12.30" or "-0.5". */
export function isMoneyString(value: string): boolean {
  return MONEY.test(value)
}

/** True if the string is a decimal whose value is zero ("0.00", "-0.00"). */
export function isZeroMoney(value: string): boolean {
  const match = MONEY.exec(value)
  if (!match) return false
  const [, , whole, fraction = ''] = match
  return /^0+$/.test(whole) && /^0*$/.test(fraction)
}

/** "-12360.00" becomes "-$12,360.00". Anything that is not a decimal becomes "—". */
export function formatMoney(value: string): string {
  const match = MONEY.exec(value)
  if (!match) return '—'
  const [, sign, whole, fraction = ''] = match
  const digits = whole.replace(/^0+(?=\d)/, '')
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const cents = (fraction + '00').slice(0, 2)
  const isZero = /^0+$/.test(digits) && /^0*$/.test(fraction)
  const prefix = sign && !isZero ? '-' : ''
  return `${prefix}${CURRENCY_SYMBOL}${grouped}.${cents}`
}

const MONTHS: Record<string, string> = {
  '01': 'Jan',
  '02': 'Feb',
  '03': 'Mar',
  '04': 'Apr',
  '05': 'May',
  '06': 'Jun',
  '07': 'Jul',
  '08': 'Aug',
  '09': 'Sep',
  '10': 'Oct',
  '11': 'Nov',
  '12': 'Dec',
}

/**
 * "2026-06-15" becomes "Jun 15, 2026". Built from the string's parts, because
 * new Date("2026-06-15") is midnight UTC and shows the previous day in the
 * Americas.
 */
export function formatDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return '—'
  const [, year, month, day] = match
  const name = MONTHS[month]
  if (!name) return '—'
  return `${name} ${day.replace(/^0/, '')}, ${year}`
}

/** True for a negative amount that is not zero ("-0.00" is not negative). */
export function isNegativeMoney(value: string): boolean {
  const match = MONEY.exec(value)
  if (!match) return false
  return match[1] === '-' && !/^0*$/.test(match[2] + (match[3] ?? ''))
}

/** True for a positive amount that is not zero. */
export function isPositiveMoney(value: string): boolean {
  const match = MONEY.exec(value)
  if (!match) return false
  return match[1] === '' && !/^0*$/.test(match[2] + (match[3] ?? ''))
}

/**
 * Flip the sign of a money string, for display only (expenses arrive negative
 * and read better as positive spend). String operation: "-12.30" becomes
 * "12.30", "12.30" becomes "-12.30", and zero stays "0.00" rather than "-0.00".
 * Anything that is not a decimal is returned unchanged.
 */
export function flipSign(value: string): string {
  const match = MONEY.exec(value)
  if (!match) return value
  const [, sign, whole, fraction = ''] = match
  if (/^0*$/.test(whole + fraction))
    return `${whole}${fraction ? '.' + fraction : ''}`
  return sign
    ? `${whole}${fraction ? '.' + fraction : ''}`
    : `-${whole}${fraction ? '.' + fraction : ''}`
}

/**
 * Exact sum of money strings, in BigInt integer cents. The single documented
 * exception to "the frontend does no money math" (see the top of this file):
 * used only for the "Other" bar. Each value must be a decimal with at most two
 * decimal places; anything else throws rather than guessing.
 */
export function sumMoney(values: readonly string[]): string {
  let cents = 0n
  for (const value of values) {
    const match = MONEY.exec(value)
    if (!match || (match[3] ?? '').length > 2) {
      throw new Error('sumMoney: not a money string')
    }
    const [, sign, whole, fraction = ''] = match
    const amount = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2))
    cents += sign ? -amount : amount
  }
  const negative = cents < 0n
  const absolute = negative ? -cents : cents
  const whole = absolute / 100n
  const fraction = String(absolute % 100n).padStart(2, '0')
  return `${negative ? '-' : ''}${whole}.${fraction}`
}

/** "2026-06" becomes "Jun 2026". */
export function formatMonth(value: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(value)
  if (!match) return '—'
  const name = MONTHS[match[2]]
  return name ? `${name} ${match[1]}` : '—'
}

/** "2026-06" becomes "Jun". For tight chart axes. */
export function formatMonthShort(value: string): string {
  const match = /^\d{4}-(\d{2})$/.exec(value)
  return (match && MONTHS[match[1]]) || '—'
}

/** "2026-06-15" becomes "Jun 15". For tight chart axes. */
export function formatDateShort(value: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(value)
  const name = match && MONTHS[match[1]]
  return match && name ? `${name} ${match[2].replace(/^0/, '')}` : '—'
}
