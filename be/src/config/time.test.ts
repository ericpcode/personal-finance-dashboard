import { describe, expect, it } from 'vitest'
import {
  addDays,
  addMonths,
  dateInZone,
  daysBetween,
  isIsoDate,
  isIsoMonth,
  monthInZone,
  nextMonthStart,
} from './time.js'

describe('dateInZone / monthInZone', () => {
  it('buckets an instant by the zone, not by UTC', () => {
    // 02:30 UTC on July 1 is still June 30 in New York (UTC-4 in summer).
    const instant = new Date('2026-07-01T02:30:00Z')
    expect(dateInZone(instant, 'UTC')).toBe('2026-07-01')
    expect(dateInZone(instant, 'America/New_York')).toBe('2026-06-30')
    expect(monthInZone(instant, 'UTC')).toBe('2026-07')
    expect(monthInZone(instant, 'America/New_York')).toBe('2026-06')
    // And a zone ahead of UTC moves a late-evening UTC time to the next day.
    expect(dateInZone(new Date('2026-06-30T20:00:00Z'), 'Asia/Tokyo')).toBe(
      '2026-07-01',
    )
  })

  it('handles the year boundary and daylight saving changes', () => {
    expect(
      dateInZone(new Date('2027-01-01T03:00:00Z'), 'America/New_York'),
    ).toBe('2026-12-31')
    // Spring-forward day (2026-03-08 in New York): still a plain date.
    expect(
      dateInZone(new Date('2026-03-08T07:30:00Z'), 'America/New_York'),
    ).toBe('2026-03-08')
    expect(
      dateInZone(new Date('2026-11-01T04:30:00Z'), 'America/New_York'),
    ).toBe('2026-11-01')
  })
})

describe('date helpers', () => {
  it('validates real calendar dates and months', () => {
    expect(isIsoDate('2026-02-28')).toBe(true)
    expect(isIsoDate('2024-02-29')).toBe(true)
    for (const bad of [
      '2026-02-29',
      '2026-13-01',
      '2026-00-10',
      '2026-1-1',
      '',
      '2026-06-15T00:00',
    ]) {
      expect(isIsoDate(bad)).toBe(false)
    }
    expect(isIsoMonth('2026-12')).toBe(true)
    for (const bad of ['2026-13', '2026-00', '2026-6', '2026-06-01']) {
      expect(isIsoMonth(bad)).toBe(false)
    }
  })

  it('adds days and months without using the local time zone', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01')
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(addMonths('2026-11', 3)).toBe('2027-02')
    expect(addMonths('2026-06', -11)).toBe('2025-07')
    expect(nextMonthStart('2026-12')).toBe('2027-01-01')
    expect(daysBetween('2026-06-01', '2026-06-15')).toBe(14)
    expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2)
  })
})
