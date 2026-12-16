/**
 * Time zone helpers. The database stays UTC. APP_TIMEZONE is used only to
 * turn a point in time into a calendar day or month ("today", "this month",
 * the day a snapshot belongs to). Plain date columns are never converted.
 *
 * Dates are YYYY-MM-DD strings and months are YYYY-MM strings throughout,
 * so no date math ever goes through the machine's local time zone.
 */

/** Calendar date (YYYY-MM-DD) of an instant in the given IANA time zone. */
export function dateInZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant)
  const get = (type: string) => parts.find((p) => p.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** Calendar month (YYYY-MM) of an instant in the given time zone. */
export function monthInZone(instant: Date, timeZone: string): string {
  return dateInZone(instant, timeZone).slice(0, 7)
}

/** True for a real calendar date written YYYY-MM-DD. */
export function isIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(Date.UTC(y, mo - 1, d))
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d
  )
}

/** True for a month written YYYY-MM (01 to 12). */
export function isIsoMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
}

/** The date `days` after (negative: before) a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** The month `months` after (negative: before) a YYYY-MM month. */
export function addMonths(month: string, months: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  return `${String(year).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** First day of a YYYY-MM month. */
export function monthStart(month: string): string {
  return `${month}-01`
}

/** First day of the month after a YYYY-MM month (an exclusive end). */
export function nextMonthStart(month: string): string {
  return monthStart(addMonths(month, 1))
}

/** Whole days from one YYYY-MM-DD date to a later one. */
export function daysBetween(from: string, to: string): number {
  const ms = (s: string) => {
    const [y, m, d] = s.split('-').map(Number) as [number, number, number]
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((ms(to) - ms(from)) / 86_400_000)
}
