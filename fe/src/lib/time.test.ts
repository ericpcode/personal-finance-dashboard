import { describe, expect, it } from 'vitest'
import {
  addDays,
  addMonths,
  APP_TIMEZONE,
  dateInZone,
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
