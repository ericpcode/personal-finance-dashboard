/**
 * Quantities and prices, formatted from their strings.
 *
 * The API sends quantities and prices as decimal strings with up to 8 decimals
 * ("0.12345678", "10.00000000") and they can be very large, so converting them
 * to a JavaScript number would lose digits. Everything here is string work: no
 * Number(), no parseFloat, no arithmetic. compareDecimal() only orders two
 * strings (used to rank holdings); it never produces a value.
 */
import { CURRENCY_SYMBOL } from './money.ts'

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/

type Parts = {
  negative: boolean
  /** Whole digits with leading zeros removed ("0" for none). */
  whole: string
  /** Fraction digits with trailing zeros removed ("" for none). */
  fraction: string
}

function parse(value: string): Parts | null {
  const match = DECIMAL.exec(value)
  if (!match) return null
  const [, sign, wholeRaw, fractionRaw = ''] = match
  const whole = wholeRaw.replace(/^0+(?=\d)/, '')
  const fraction = fractionRaw.replace(/0+$/, '')
  const isZero = whole === '0' && fraction === ''
  return { negative: sign === '-' && !isZero, whole, fraction }
}

const group = (whole: string) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/**
 * "10.00000000" becomes "10", "0.12345678" stays, "1234567.50" becomes
 * "1,234,567.5". Every significant digit is kept, never rounded. Anything that
 * is not a decimal becomes "—".
 */
export function formatQuantity(value: string): string {
  const p = parse(value)
  if (!p) return '—'
  const fraction = p.fraction ? `.${p.fraction}` : ''
  return `${p.negative ? '-' : ''}${group(p.whole)}${fraction}`
}

/**
 * "100.00000000" becomes "$100.00", "0.12345678" becomes "$0.12345678": at
 * least two decimals, more only when the price really has them. Never rounded.
 */
export function formatPrice(value: string): string {
  const p = parse(value)
  if (!p) return '—'
  const fraction = p.fraction.padEnd(2, '0')
  return `${p.negative ? '-' : ''}${CURRENCY_SYMBOL}${group(p.whole)}.${fraction}`
}

/**
 * Orders two decimal strings: -1 if a is smaller, 0 if they are the same
 * number (however they are written), 1 if a is larger. Compares sign, then
 * digit count, then digit by digit, so it is exact for any length. Throws on
 * anything that is not a decimal (the API schema has already checked).
 */
export function compareDecimal(a: string, b: string): -1 | 0 | 1 {
  const x = parse(a)
  const y = parse(b)
  if (!x || !y) throw new Error('compareDecimal: not a decimal string')
  const xs = rank(x)
  const ys = rank(y)
  if (xs !== ys) return xs < ys ? -1 : 1
  if (xs === 0) return 0
  const magnitude = compareMagnitude(x, y)
  if (magnitude === 0) return 0
  // Two negatives: the larger magnitude is the smaller number.
  return xs < 0 ? (magnitude === 1 ? -1 : 1) : magnitude
}

/** -1 negative, 0 zero, 1 positive. */
function rank(p: Parts): -1 | 0 | 1 {
  if (p.whole === '0' && p.fraction === '') return 0
  return p.negative ? -1 : 1
}

function compareMagnitude(x: Parts, y: Parts): -1 | 0 | 1 {
  if (x.whole.length !== y.whole.length) {
    return x.whole.length < y.whole.length ? -1 : 1
  }
  if (x.whole !== y.whole) return x.whole < y.whole ? -1 : 1
  // Same whole part: compare fractions as digit strings padded to one length.
  const width = Math.max(x.fraction.length, y.fraction.length)
  const fx = x.fraction.padEnd(width, '0')
  const fy = y.fraction.padEnd(width, '0')
  if (fx === fy) return 0
  return fx < fy ? -1 : 1
}
