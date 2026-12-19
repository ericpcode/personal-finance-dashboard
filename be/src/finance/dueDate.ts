/**
 * The next payment due date from a day of the month (1-31).
 *
 * Pure: dates are YYYY-MM-DD strings and "today" is passed in (already turned
 * into a calendar day in APP_TIMEZONE by the caller), so nothing here reads a
 * clock or the machine's time zone. Integer math only.
 */
import { addMonths, daysBetween } from '../config/time.js'

export interface NextDue {
  /** YYYY-MM-DD */
  date: string
  /** Whole days from today; 0 means due today. */
  days_until: number
}

/** True for an integer 1 to 31. */
export function isValidDueDay(day: unknown): day is number {
  return (
    typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 31
  )
}

/** Days in a YYYY-MM month (28 to 31, leap years included). */
export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number]
  // Day 0 of the next month is the last day of this one.
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** The due day inside a month: clamped to the month's length (31 -> 30, 28/29). */
function dueInMonth(month: string, dueDay: number): string {
  const day = Math.min(dueDay, daysInMonth(month))
  return `${month}-${String(day).padStart(2, '0')}`
}

/**
 * The first due date that is today or later. Due today counts as due today
 * (days_until 0). After this month's due date it is next month's, with the
 * day clamped again for that month; December rolls into January.
 */
export function nextDueDate(today: string, dueDay: number): NextDue {
  if (!isValidDueDay(dueDay)) throw new Error('Invalid due day')
  const month = today.slice(0, 7)
  let date = dueInMonth(month, dueDay)
  if (date < today) date = dueInMonth(addMonths(month, 1), dueDay)
  return { date, days_until: daysBetween(today, date) }
}
