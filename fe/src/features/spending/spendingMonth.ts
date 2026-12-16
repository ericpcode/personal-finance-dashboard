import { addMonths, lastDayOfMonth } from '@/lib/time.ts'

/** How many months back the picker (and Previous) can go, this month included. */
export const MONTH_CHOICES = 24

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

/**
 * The month to show, from the URL. Anything that is not a real YYYY-MM is
 * ignored, and a month after the current one is clamped to the current one.
 * (YYYY-MM strings compare correctly as text.)
 */
export function resolveMonth(
  value: string | null,
  currentMonth: string,
): string {
  if (!value || !MONTH.test(value)) return currentMonth
  return value > currentMonth ? currentMonth : value
}

/** The earliest month the picker offers. */
export const earliestMonth = (currentMonth: string) =>
  addMonths(currentMonth, -(MONTH_CHOICES - 1))

/** Newest first: the current month back MONTH_CHOICES months. */
export function monthChoices(currentMonth: string): string[] {
  return Array.from({ length: MONTH_CHOICES }, (_, i) =>
    addMonths(currentMonth, -i),
  )
}

/** The previous month, or null at the earliest choice. */
export function previousMonth(month: string, currentMonth: string) {
  return month <= earliestMonth(currentMonth) ? null : addMonths(month, -1)
}

/** The next month, or null at the current month: never past it. */
export function nextMonth(month: string, currentMonth: string) {
  return month >= currentMonth ? null : addMonths(month, 1)
}

/** First and last day of a month, for the transactions link. */
export function monthRange(month: string) {
  return { from: `${month}-01`, to: lastDayOfMonth(month) }
}

/** What the page is showing: one month, or a whole calendar year. */
export type Period =
  { kind: 'month'; month: string } | { kind: 'year'; year: string }

const YEAR = /^\d{4}$/

/** The earliest year the picker offers (the year of the earliest month). */
export const earliestYear = (currentMonth: string) =>
  earliestMonth(currentMonth).slice(0, 4)

/**
 * The period to show, from the URL's `month` and `year`. A valid month wins,
 * then a valid year; anything else is ignored and means the current month. A
 * month or year past the current one is clamped to it, and a year before the
 * earliest the picker offers is raised to it.
 */
export function resolvePeriod(
  monthParam: string | null,
  yearParam: string | null,
  currentMonth: string,
): Period {
  if (monthParam && MONTH.test(monthParam)) {
    return { kind: 'month', month: resolveMonth(monthParam, currentMonth) }
  }
  if (yearParam && YEAR.test(yearParam)) {
    const [first, last] = [earliestYear(currentMonth), currentMonth.slice(0, 4)]
    return {
      kind: 'year',
      year: yearParam < first ? first : yearParam > last ? last : yearParam,
    }
  }
  return { kind: 'month', month: currentMonth }
}

/** Newest first: the current year back to the earliest year offered. */
export function yearChoices(currentMonth: string): string[] {
  const first = earliestYear(currentMonth)
  const years: string[] = []
  for (
    let year = currentMonth.slice(0, 4);
    year >= first;
    year = addMonths(`${year}-01`, -12).slice(0, 4)
  ) {
    years.push(year)
  }
  return years
}

/** The months of one year the picker offers, January first. */
export function monthsOfYear(year: string, currentMonth: string): string[] {
  return monthChoices(currentMonth)
    .filter((m) => m.startsWith(`${year}-`))
    .reverse()
}

/**
 * The same calendar month in another year, kept inside the months offered
 * (so 2026-08 moved to a year that ends in June lands on that June).
 */
export function monthInYear(
  month: string,
  year: string,
  currentMonth: string,
): string {
  const moved = `${year}-${month.slice(5)}`
  const [first, last] = [earliestMonth(currentMonth), currentMonth]
  return moved < first ? first : moved > last ? last : moved
}

/** One step back: a month, or a year. Null at the earliest offered. */
export function previousPeriod(
  period: Period,
  currentMonth: string,
): Period | null {
  if (period.kind === 'month') {
    const month = previousMonth(period.month, currentMonth)
    return month ? { kind: 'month', month } : null
  }
  return period.year <= earliestYear(currentMonth)
    ? null
    : { kind: 'year', year: addMonths(`${period.year}-01`, -12).slice(0, 4) }
}

/** One step forward: never past the current month or year. */
export function nextPeriod(
  period: Period,
  currentMonth: string,
): Period | null {
  if (period.kind === 'month') {
    const month = nextMonth(period.month, currentMonth)
    return month ? { kind: 'month', month } : null
  }
  return period.year >= currentMonth.slice(0, 4)
    ? null
    : { kind: 'year', year: addMonths(`${period.year}-01`, 12).slice(0, 4) }
}

/** First and last day of a period (a year runs January 1 to December 31). */
export function periodRange(period: Period) {
  return period.kind === 'month'
    ? monthRange(period.month)
    : { from: `${period.year}-01-01`, to: `${period.year}-12-31` }
}

/** The URL query for a period. */
export function periodSearch(period: Period): URLSearchParams {
  return period.kind === 'month'
    ? new URLSearchParams({ month: period.month })
    : new URLSearchParams({ year: period.year })
}

/**
 * A readable label for the dates the API answered for: a whole calendar year
 * reads "2026", anything else is named by its first month.
 */
export function rangeLabel(
  from: string,
  to: string,
  formatMonth: (month: string) => string,
): string {
  return from.endsWith('-01-01') &&
    to.endsWith('-12-31') &&
    from.slice(0, 4) === to.slice(0, 4)
    ? from.slice(0, 4)
    : formatMonth(from.slice(0, 7))
}
