/**
 * Calendar helpers. Dates are "YYYY-MM-DD" strings and months "YYYY-MM"; they
 * are never parsed with new Date("YYYY-MM-DD") (that is midnight UTC and shows
 * the previous day in the Americas). Arithmetic goes through Date.UTC on
 * numeric parts, which has no time zone or daylight-saving shifts.
 *
 * This file is exempt from the ESLint ban on Number(): it handles dates, not
 * money.
 */

const FALLBACK_TIMEZONE = 'America/New_York'

function validZone(zone: string | undefined): string {
  if (!zone) return FALLBACK_TIMEZONE
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return zone
  } catch {
    return FALLBACK_TIMEZONE
  }
}

/**
 * The time zone that decides "which month is now" on the frontend. It must
 * match the backend's APP_TIMEZONE. Optional override: VITE_APP_TIMEZONE
 * (not a secret).
 */
export const APP_TIMEZONE: string = validZone(import.meta.env.VITE_APP_TIMEZONE)

const pad = (n: number) => String(n).padStart(2, '0')

/** The calendar date (YYYY-MM-DD) of an instant, in a time zone. */
export function dateInZone(now: Date, timeZone: string = APP_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** The month (YYYY-MM) of an instant, in a time zone. */
export function monthInZone(
  now: Date,
  timeZone: string = APP_TIMEZONE,
): string {
  return dateInZone(now, timeZone).slice(0, 7)
}

/** Add days to a YYYY-MM-DD date (negative to subtract). */
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const moved = new Date(Date.UTC(year, month - 1, day + days))
  return `${moved.getUTCFullYear()}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`
}

/** Add months to a YYYY-MM month (negative to subtract). */
export function addMonths(month: string, months: number): string {
  const [year, m] = month.split('-').map(Number)
  const moved = new Date(Date.UTC(year, m - 1 + months, 1))
  return `${moved.getUTCFullYear()}-${pad(moved.getUTCMonth() + 1)}`
}

/** The last day (YYYY-MM-DD) of a YYYY-MM month. */
export function lastDayOfMonth(month: string): string {
  const [year, m] = month.split('-').map(Number)
  // Day 0 of the next month is the last day of this one.
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate()
  return `${month}-${pad(last)}`
}

/** True for a real calendar date written YYYY-MM-DD (so not 2026-02-30). */
export function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const [year, month, day] = [match[1], match[2], match[3]].map(Number)
  const moved = new Date(Date.UTC(year, month - 1, day))
  return (
    moved.getUTCFullYear() === year &&
    moved.getUTCMonth() === month - 1 &&
    moved.getUTCDate() === day
  )
}

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

/**
 * An ISO UTC instant as a short local time in a time zone, with the zone's
 * abbreviation: "Jun 15, 2026, 10:32 AM EDT" ("Jun 15, 10:32 AM EDT" with
 * year: false). Built from parts so the spacing never depends on the ICU
 * version. A bare YYYY-MM-DD shows as a date only; anything else as "—".
 */
export function formatDateTime(
  value: string,
  {
    timeZone = APP_TIMEZONE,
    year = true,
  }: { timeZone?: string; year?: boolean } = {},
): string {
  if (!ISO_INSTANT.test(value)) {
    if (!isIsoDate(value)) return '—'
    const [y, m, d] = value.split('-').map(Number)
    return `${MONTH_NAMES[m - 1]} ${d}${year ? `, ${y}` : ''}`
  }
  const instant = new Date(value)
  if (Number.isNaN(instant.getTime())) return '—'
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h12',
    timeZoneName: 'short',
  }).formatToParts(instant)
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? ''
  const month = MONTH_NAMES[Number(get('month')) - 1] ?? ''
  const date = `${month} ${get('day')}${year ? `, ${get('year')}` : ''}`
  const period = get('dayPeriod').toUpperCase()
  return `${date}, ${get('hour')}:${get('minute')} ${period} ${get('timeZoneName')}`
}
