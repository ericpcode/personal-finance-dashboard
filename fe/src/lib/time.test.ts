import { describe, expect, it } from 'vitest'
import {
  addDays,
  addMonths,
  APP_TIMEZONE,
  dateInZone,
  formatDateTime,
  isIsoDate,
  lastDayOfMonth,
  monthInZone,
} from './time.ts'

const NY = 'America/New_York'

describe('APP_TIMEZONE', () => {
  it('defaults to America/New_York', () => {
    expect(APP_TIMEZONE).toBe(NY)
  })
})

describe('dateInZone / monthInZone (Eastern time)', () => {
  it('uses the Eastern calendar day, not the UTC one (daylight time, UTC-4)', () => {
    // 03:59 UTC on July 1 is 23:59 on June 30 in New York.
    expect(dateInZone(new Date('2026-07-01T03:59:00Z'), NY)).toBe('2026-06-30')
    expect(monthInZone(new Date('2026-07-01T03:59:00Z'), NY)).toBe('2026-06')
    expect(dateInZone(new Date('2026-07-01T04:00:00Z'), NY)).toBe('2026-07-01')
    expect(monthInZone(new Date('2026-07-01T04:00:00Z'), NY)).toBe('2026-07')
  })

  it('uses the Eastern calendar day in standard time (UTC-5)', () => {
    expect(monthInZone(new Date('2027-01-01T04:59:00Z'), NY)).toBe('2026-12')
    expect(monthInZone(new Date('2027-01-01T05:00:00Z'), NY)).toBe('2027-01')
  })

  it('follows another zone when asked', () => {
    expect(dateInZone(new Date('2026-06-30T20:00:00Z'), 'Asia/Tokyo')).toBe(
      '2026-07-01',
    )
  })
})

describe('addDays', () => {
  it('crosses month and year boundaries', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-06-15', -731)).toBe('2024-06-14')
  })

  it('is not shifted by daylight saving changes', () => {
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09')
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02')
  })
})

describe('addMonths', () => {
  it('crosses year boundaries', () => {
    expect(addMonths('2027-01', -1)).toBe('2026-12')
    expect(addMonths('2027-01', -11)).toBe('2026-02')
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2026-06', -12)).toBe('2025-06')
  })
})

describe('isIsoDate', () => {
  it('accepts real calendar dates', () => {
    expect(isIsoDate('2026-06-15')).toBe(true)
    expect(isIsoDate('2028-02-29')).toBe(true)
  })
  it('rejects impossible dates and other shapes', () => {
    for (const bad of [
      '2026-02-30',
      '2027-02-29',
      '2026-13-01',
      '2026-00-10',
      '2026-6-15',
      '06/15/2026',
      '2026-06-15T00:00',
      '',
    ]) {
      expect(isIsoDate(bad)).toBe(false)
    }
  })
})

describe('lastDayOfMonth', () => {
  it('handles month lengths, leap years and December', () => {
    expect(lastDayOfMonth('2026-01')).toBe('2026-01-31')
    expect(lastDayOfMonth('2026-02')).toBe('2026-02-28')
    expect(lastDayOfMonth('2028-02')).toBe('2028-02-29')
    expect(lastDayOfMonth('2026-04')).toBe('2026-04-30')
    expect(lastDayOfMonth('2026-12')).toBe('2026-12-31')
  })
})

describe('formatDateTime', () => {
  const ny = (v: string, year = true) =>
    formatDateTime(v, { timeZone: NY, year })

  it('formats in the app time zone with its abbreviation', () => {
    expect(ny('2026-06-15T14:32:00.000Z')).toBe('Jun 15, 2026, 10:32 AM EDT')
    expect(ny('2026-12-19T15:05:00.000Z')).toBe('Dec 19, 2026, 10:05 AM EST')
    expect(ny('2026-12-19T15:05:00.000Z', false)).toBe('Dec 19, 10:05 AM EST')
    expect(ny('2026-12-19T15:05:00Z')).toBe('Dec 19, 2026, 10:05 AM EST')
  })

  it('uses the local day across midnight UTC', () => {
    // 03:30 UTC on Dec 20 is 10:30 PM on Dec 19 in New York.
    expect(ny('2026-12-20T03:30:00.000Z')).toBe('Dec 19, 2026, 10:30 PM EST')
    expect(ny('2026-12-20T05:00:00.000Z')).toBe('Dec 20, 2026, 12:00 AM EST')
    // And across a year boundary.
    expect(ny('2027-01-01T04:59:00.000Z')).toBe('Dec 31, 2026, 11:59 PM EST')
  })

  it('follows daylight-saving changes', () => {
    // Spring forward, Mar 8 2026: 1:59 AM EST, then 3:00 AM EDT.
    expect(ny('2026-03-08T06:59:00.000Z')).toBe('Mar 8, 2026, 1:59 AM EST')
    expect(ny('2026-03-08T07:00:00.000Z')).toBe('Mar 8, 2026, 3:00 AM EDT')
    // Fall back, Nov 1 2026: 1:30 AM happens twice, told apart by the zone.
    expect(ny('2026-11-01T05:30:00.000Z')).toBe('Nov 1, 2026, 1:30 AM EDT')
    expect(ny('2026-11-01T06:30:00.000Z')).toBe('Nov 1, 2026, 1:30 AM EST')
  })

  it('works in another zone', () => {
    expect(
      formatDateTime('2026-06-15T14:32:00.000Z', { timeZone: 'UTC' }),
    ).toBe('Jun 15, 2026, 2:32 PM UTC')
  })

  it('shows a bare date as a date only, and anything else as a dash', () => {
    expect(ny('2026-06-15')).toBe('Jun 15, 2026')
    expect(ny('2026-02-30')).toBe('—')
    expect(ny('not a time')).toBe('—')
    expect(ny('2026-06-15T14:32:00+02:00')).toBe('—')
    expect(ny('')).toBe('—')
  })
})
