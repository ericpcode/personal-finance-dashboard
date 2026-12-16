import { addDays, dateInZone } from '../config/time.js'

/**
 * Calendar date as YYYY-MM-DD (what a person means by "today"). In the given
 * IANA time zone, or the machine's local zone if none is given.
 */
export function localDate(d: Date, timeZone?: string): string {
  if (timeZone) return dateInZone(d, timeZone)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** The calendar date `days` before `d` (same zone rules as localDate). */
export function daysBefore(d: Date, days: number, timeZone?: string): string {
  return addDays(localDate(d, timeZone), -days)
}
