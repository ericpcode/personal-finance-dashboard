/**
 * Money strings (numeric(14,2) as Drizzle returns them) to integer cents.
 * Parsed as text, never with parseFloat or Number() on the decimal.
 */
export function moneyToCents(value: string): number {
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim())
  if (!m) throw new Error('Invalid money string')
  const whole = Number.parseInt(m[2] ?? '0', 10)
  const frac = Number.parseInt((m[3] ?? '').padEnd(2, '0') || '0', 10)
  const cents = whole * 100 + frac
  if (!Number.isSafeInteger(cents)) throw new Error('Money value out of range')
  return m[1] && cents !== 0 ? -cents : cents
}
