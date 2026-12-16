import { describe, expect, it } from 'vitest'
import {
  MONTH_CHOICES,
  monthInYear,
  monthsOfYear,
  nextPeriod,
  periodRange,
  periodSearch,
  previousPeriod,
  rangeLabel,
  resolvePeriod,
  yearChoices,
  earliestMonth,
  monthChoices,
  monthRange,
  nextMonth,
  previousMonth,
  resolveMonth,
} from './spendingMonth.ts'

const NOW = '2026-06'

describe('resolveMonth', () => {
  it('uses a valid month', () => {
    expect(resolveMonth('2026-02', NOW)).toBe('2026-02')
    expect(resolveMonth('2026-06', NOW)).toBe('2026-06')
  })
  it('clamps a month after the current one', () => {
    expect(resolveMonth('2026-07', NOW)).toBe(NOW)
    expect(resolveMonth('2027-01', NOW)).toBe(NOW)
  })
  it('ignores anything that is not a real YYYY-MM', () => {
    for (const bad of [
      null,
      '',
      '2026-13',
      '2026-00',
      '26-05',
      '2026-5',
      'x',
    ]) {
      expect(resolveMonth(bad, NOW)).toBe(NOW)
    }
  })
})

describe('previousMonth / nextMonth', () => {
  it('crosses the year boundary both ways', () => {
    expect(previousMonth('2026-01', NOW)).toBe('2025-12')
    expect(nextMonth('2025-12', NOW)).toBe('2026-01')
  })
  it('never goes past the current month', () => {
    expect(nextMonth(NOW, NOW)).toBeNull()
    expect(nextMonth('2026-05', NOW)).toBe('2026-06')
  })
  it('stops at the earliest month the picker offers', () => {
    const earliest = earliestMonth(NOW)
    expect(earliest).toBe('2024-07')
    expect(previousMonth(earliest, NOW)).toBeNull()
    expect(previousMonth('2024-08', NOW)).toBe('2024-07')
  })
})

describe('monthChoices', () => {
  it('lists the current month back, newest first', () => {
    const choices = monthChoices(NOW)
    expect(choices).toHaveLength(MONTH_CHOICES)
    expect(choices[0]).toBe('2026-06')
    expect(choices[1]).toBe('2026-05')
    expect(choices.at(-1)).toBe('2024-07')
    expect(choices).toContain('2025-12')
  })
})

describe('monthRange', () => {
  it('gives the first and last day', () => {
    expect(monthRange('2026-02')).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    })
    expect(monthRange('2028-02').to).toBe('2028-02-29')
    expect(monthRange('2026-12').to).toBe('2026-12-31')
  })
})

describe('resolvePeriod', () => {
  it('defaults to the current month', () => {
    expect(resolvePeriod(null, null, NOW)).toEqual({
      kind: 'month',
      month: NOW,
    })
  })
  it('reads a month, or else a year', () => {
    expect(resolvePeriod('2026-02', null, NOW)).toEqual({
      kind: 'month',
      month: '2026-02',
    })
    expect(resolvePeriod(null, '2025', NOW)).toEqual({
      kind: 'year',
      year: '2025',
    })
  })
  it('lets a valid month win over a year', () => {
    expect(resolvePeriod('2026-02', '2025', NOW)).toEqual({
      kind: 'month',
      month: '2026-02',
    })
  })
  it('clamps a year after the current one, and before the earliest offered', () => {
    expect(resolvePeriod(null, '2031', NOW)).toEqual({
      kind: 'year',
      year: '2026',
    })
    expect(resolvePeriod(null, '2019', NOW)).toEqual({
      kind: 'year',
      year: '2024',
    })
  })
  it('ignores values that are not a real year', () => {
    for (const bad of ['26', '2026-01', 'abcd', '', '20266']) {
      expect(resolvePeriod(null, bad, NOW)).toEqual({
        kind: 'month',
        month: NOW,
      })
    }
    // A bad month does not hide a good year.
    expect(resolvePeriod('2026-13', '2025', NOW)).toEqual({
      kind: 'year',
      year: '2025',
    })
  })
})

describe('years', () => {
  it('lists the current year back to the earliest, newest first', () => {
    expect(yearChoices(NOW)).toEqual(['2026', '2025', '2024'])
    expect(yearChoices('2026-01')).toEqual(['2026', '2025', '2024'])
    // The 24-month window starts in January 2025, so 2024 is not offered.
    expect(yearChoices('2026-12')).toEqual(['2026', '2025'])
  })

  it('lists a year’s months, January first, only those offered', () => {
    expect(monthsOfYear('2026', NOW)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
    ])
    expect(monthsOfYear('2025', NOW)).toHaveLength(12)
    // The earliest year is partial: it starts where the 24 months start.
    expect(monthsOfYear('2024', NOW)).toEqual([
      '2024-07',
      '2024-08',
      '2024-09',
      '2024-10',
      '2024-11',
      '2024-12',
    ])
  })

  it('moves a month to another year, kept inside the months offered', () => {
    expect(monthInYear('2026-03', '2025', NOW)).toBe('2025-03')
    expect(monthInYear('2026-03', '2024', NOW)).toBe('2024-07')
    expect(monthInYear('2025-11', '2026', NOW)).toBe('2026-06')
  })
})

describe('previousPeriod / nextPeriod for years', () => {
  const year = (y: string) => ({ kind: 'year' as const, year: y })
  it('steps by year', () => {
    expect(previousPeriod(year('2026'), NOW)).toEqual(year('2025'))
    expect(nextPeriod(year('2025'), NOW)).toEqual(year('2026'))
  })
  it('stops at the earliest and the current year', () => {
    expect(previousPeriod(year('2024'), NOW)).toBeNull()
    expect(nextPeriod(year('2026'), NOW)).toBeNull()
  })
  it('still steps by month for a month, across the year boundary', () => {
    expect(previousPeriod({ kind: 'month', month: '2026-01' }, NOW)).toEqual({
      kind: 'month',
      month: '2025-12',
    })
    expect(nextPeriod({ kind: 'month', month: NOW }, NOW)).toBeNull()
  })
})

describe('periodRange / periodSearch / rangeLabel', () => {
  it('gives January 1 to December 31 for a year', () => {
    expect(periodRange({ kind: 'year', year: '2025' })).toEqual({
      from: '2025-01-01',
      to: '2025-12-31',
    })
  })
  it('writes the URL query for each kind', () => {
    expect(periodSearch({ kind: 'month', month: '2026-02' }).toString()).toBe(
      'month=2026-02',
    )
    expect(periodSearch({ kind: 'year', year: '2025' }).toString()).toBe(
      'year=2025',
    )
  })
  it('labels a whole year by its year and anything else by its month', () => {
    const month = (m: string) => `M:${m}`
    expect(rangeLabel('2025-01-01', '2025-12-31', month)).toBe('2025')
    expect(rangeLabel('2026-01-01', '2026-01-31', month)).toBe('M:2026-01')
    expect(rangeLabel('2026-06-01', '2026-06-15', month)).toBe('M:2026-06')
  })
})
