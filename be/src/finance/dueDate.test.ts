import { describe, expect, it } from 'vitest'
import { dateInZone } from '../config/time.js'
import { daysInMonth, isValidDueDay, nextDueDate } from './dueDate.js'

const next = (today: string, day: number) => nextDueDate(today, day)

describe('daysInMonth', () => {
  it('knows short months and leap years', () => {
    expect(daysInMonth('2031-01')).toBe(31)
    expect(daysInMonth('2031-04')).toBe(30)
    expect(daysInMonth('2031-02')).toBe(28)
    expect(daysInMonth('2032-02')).toBe(29) // leap
    expect(daysInMonth('2100-02')).toBe(28) // century, not leap
    expect(daysInMonth('2000-02')).toBe(29) // every 400 years
  })
})

describe('isValidDueDay', () => {
  it('takes integers 1 to 31 only', () => {
    for (const ok of [1, 15, 31]) expect(isValidDueDay(ok)).toBe(true)
    for (const bad of [0, 32, -1, 1.5, NaN, '5', null, undefined]) {
      expect(isValidDueDay(bad)).toBe(false)
    }
  })
  it('nextDueDate refuses an invalid day', () => {
    expect(() => nextDueDate('2031-05-10', 0)).toThrow()
    expect(() => nextDueDate('2031-05-10', 32)).toThrow()
  })
})

describe('nextDueDate', () => {
  it('is later this month when the day has not come yet', () => {
    expect(next('2031-05-10', 20)).toEqual({
      date: '2031-05-20',
      days_until: 10,
    })
  })

  it('is today when today is the due day (days_until 0)', () => {
    expect(next('2031-05-20', 20)).toEqual({
      date: '2031-05-20',
      days_until: 0,
    })
  })

  it('moves to next month the day after the due day', () => {
    expect(next('2031-05-21', 20)).toEqual({
      date: '2031-06-20',
      days_until: 30,
    })
  })

  it('rolls December into January of the next year', () => {
    expect(next('2031-12-28', 5)).toEqual({ date: '2032-01-05', days_until: 8 })
    expect(next('2031-12-31', 31)).toEqual({
      date: '2031-12-31',
      days_until: 0,
    })
    expect(next('2031-12-31', 30)).toEqual({
      date: '2032-01-30',
      days_until: 30,
    })
  })

  it('clamps 31 to the last day of a 30-day month', () => {
    expect(next('2031-04-10', 31)).toEqual({
      date: '2031-04-30',
      days_until: 20,
    })
  })

  it('clamps 29, 30 and 31 to the last day of February', () => {
    expect(next('2031-02-01', 29).date).toBe('2031-02-28')
    expect(next('2031-02-01', 30).date).toBe('2031-02-28')
    expect(next('2031-02-01', 31).date).toBe('2031-02-28')
    // Leap year: 29 is real, 30 and 31 clamp to it.
    expect(next('2032-02-01', 29).date).toBe('2032-02-29')
    expect(next('2032-02-01', 30).date).toBe('2032-02-29')
    expect(next('2032-02-01', 31).date).toBe('2032-02-29')
  })

  it('clamps again in the month it lands on, not the month it started in', () => {
    // Past the 30th of January: next is February, clamped to its end.
    expect(next('2031-01-31', 31)).toEqual({
      date: '2031-01-31',
      days_until: 0,
    })
    expect(next('2031-02-01', 31)).toEqual({
      date: '2031-02-28',
      days_until: 27,
    })
    // After Feb 28 the next 31 is March 31, which is a real 31.
    expect(next('2031-03-01', 31).date).toBe('2031-03-31')
    // Day 30 after Jan 30 lands in a clamped February.
    expect(next('2031-01-31', 30)).toEqual({
      date: '2031-02-28',
      days_until: 28,
    })
    expect(next('2032-01-31', 30)).toEqual({
      date: '2032-02-29',
      days_until: 29,
    })
  })

  it('crosses a leap day in days_until', () => {
    expect(next('2032-02-27', 1)).toEqual({ date: '2032-03-01', days_until: 3 })
    expect(next('2031-02-27', 1)).toEqual({ date: '2031-03-01', days_until: 2 })
  })

  it('handles day 1 on the first of the month and the last of the month', () => {
    expect(next('2031-07-01', 1)).toEqual({ date: '2031-07-01', days_until: 0 })
    expect(next('2031-07-31', 1)).toEqual({ date: '2031-08-01', days_until: 1 })
  })

  it('is never earlier than today and never more than a month away', () => {
    for (const today of [
      '2031-01-31',
      '2031-02-28',
      '2032-02-29',
      '2031-12-31',
    ]) {
      for (let day = 1; day <= 31; day++) {
        const { date, days_until } = next(today, day)
        expect(date >= today, `${today} ${day}`).toBe(true)
        expect(days_until).toBeGreaterThanOrEqual(0)
        expect(days_until).toBeLessThanOrEqual(31)
      }
    }
  })
})

describe('with the app time zone (today comes from dateInZone)', () => {
  // 2031-03-15 02:30 UTC is still March 14 in New York and already March 15 in UTC.
  const instant = new Date('2031-03-15T02:30:00Z')

  it('the same instant is a different "today" in different zones', () => {
    expect(dateInZone(instant, 'America/New_York')).toBe('2031-03-14')
    expect(dateInZone(instant, 'UTC')).toBe('2031-03-15')
  })

  it('so a card due on the 14th is due today in New York, a month away in UTC', () => {
    const ny = nextDueDate(dateInZone(instant, 'America/New_York'), 14)
    const utc = nextDueDate(dateInZone(instant, 'UTC'), 14)
    expect(ny).toEqual({ date: '2031-03-14', days_until: 0 })
    expect(utc).toEqual({ date: '2031-04-14', days_until: 30 })
  })

  it('just before and just after local midnight', () => {
    const before = new Date('2031-03-15T03:59:59Z') // 23:59:59 on the 14th, New York (EDT)
    const after = new Date('2031-03-15T04:00:00Z') // 00:00:00 on the 15th
    expect(
      nextDueDate(dateInZone(before, 'America/New_York'), 14).days_until,
    ).toBe(0)
    expect(
      nextDueDate(dateInZone(after, 'America/New_York'), 14).days_until,
    ).toBe(30)
  })

  it('a date far from midnight does not depend on the machine zone', () => {
    const noon = new Date('2031-06-10T12:00:00Z')
    expect(nextDueDate(dateInZone(noon, 'Asia/Tokyo'), 10)).toEqual({
      date: '2031-06-10',
      days_until: 0,
    })
  })
})
