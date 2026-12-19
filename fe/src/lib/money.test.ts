import { describe, expect, it, vi } from 'vitest'
import {
  flipSign,
  formatDate,
  formatDateShort,
  formatMoney,
  formatMonth,
  formatMonthShort,
  isMoneyString,
  isZeroMoney,
  isNegativeMoney,
  isPositiveMoney,
  sumMoney,
} from './money.ts'

describe('formatMoney', () => {
  it('formats positive values with grouping', () => {
    expect(formatMoney('1234567.89')).toBe('$1,234,567.89')
    expect(formatMoney('15600.00')).toBe('$15,600.00')
    expect(formatMoney('999.00')).toBe('$999.00')
  })

  it('keeps the minus sign for negative values', () => {
    expect(formatMoney('-12360.00')).toBe('-$12,360.00')
    expect(formatMoney('-0.05')).toBe('-$0.05')
  })

  it('formats zero, and never shows negative zero', () => {
    expect(formatMoney('0.00')).toBe('$0.00')
    expect(formatMoney('-0.00')).toBe('$0.00')
    expect(formatMoney('0')).toBe('$0.00')
  })

  it('pads and trims decimals to cents', () => {
    expect(formatMoney('5')).toBe('$5.00')
    expect(formatMoney('5.5')).toBe('$5.50')
  })

  it('keeps every digit of values beyond what a float can hold', () => {
    // 2^53 + 1: a JavaScript number would turn this into ...992.
    expect(formatMoney('9007199254740993.10')).toBe('$9,007,199,254,740,993.10')
    expect(formatMoney('-123456789012345678901234.56')).toBe(
      '-$123,456,789,012,345,678,901,234.56',
    )
  })

  it('shows a dash for anything that is not a decimal', () => {
    for (const bad of ['', 'abc', '12,00', '1e5', '$5.00', ' 5.00', '--5']) {
      expect(formatMoney(bad)).toBe('—')
    }
  })

  it('never converts the string to a number', () => {
    const parseFloatSpy = vi.spyOn(globalThis, 'parseFloat')
    const numberParseFloatSpy = vi.spyOn(Number, 'parseFloat')
    const parseIntSpy = vi.spyOn(globalThis, 'parseInt')
    formatMoney('-12360.00')
    formatMoney('9007199254740993.10')
    expect(parseFloatSpy).not.toHaveBeenCalled()
    expect(numberParseFloatSpy).not.toHaveBeenCalled()
    expect(parseIntSpy).not.toHaveBeenCalled()
  })
})

describe('isMoneyString', () => {
  it('accepts plain decimals only', () => {
    expect(isMoneyString('-12.30')).toBe(true)
    expect(isMoneyString('12')).toBe(true)
    expect(isMoneyString('1,200.00')).toBe(false)
  })
})

describe('formatDate', () => {
  it('formats from the string parts, with no time zone shift', () => {
    expect(formatDate('2026-06-15')).toBe('Jun 15, 2026')
    expect(formatDate('2026-01-01')).toBe('Jan 1, 2026')
    expect(formatDate('2025-12-31')).toBe('Dec 31, 2025')
  })

  it('shows a dash for anything else', () => {
    expect(formatDate('2026-13-01')).toBe('—')
    expect(formatDate('June 15')).toBe('—')
  })
})

describe('flipSign', () => {
  it('flips for display, as a string operation', () => {
    expect(flipSign('-1560.00')).toBe('1560.00')
    expect(flipSign('25.00')).toBe('-25.00')
    expect(flipSign('-0.05')).toBe('0.05')
  })

  it('keeps zero as zero, never negative zero', () => {
    expect(flipSign('0.00')).toBe('0.00')
    expect(flipSign('-0.00')).toBe('0.00')
  })

  it('keeps every digit of huge values and leaves non-money alone', () => {
    expect(flipSign('-9007199254740993.10')).toBe('9007199254740993.10')
    expect(flipSign('abc')).toBe('abc')
  })

  it('never converts to a number', () => {
    const spy = vi.spyOn(globalThis, 'parseFloat')
    const numberSpy = vi.spyOn(Number, 'parseFloat')
    flipSign('-12.00')
    expect(spy).not.toHaveBeenCalled()
    expect(numberSpy).not.toHaveBeenCalled()
  })
})

describe('isNegativeMoney / isPositiveMoney', () => {
  it('treats zero (either sign) as neither', () => {
    for (const zero of ['0.00', '-0.00', '0']) {
      expect(isNegativeMoney(zero)).toBe(false)
      expect(isPositiveMoney(zero)).toBe(false)
    }
  })
  it('classifies the rest', () => {
    expect(isNegativeMoney('-0.01')).toBe(true)
    expect(isPositiveMoney('0.01')).toBe(true)
    expect(isNegativeMoney('5.00')).toBe(false)
    expect(isPositiveMoney('-5.00')).toBe(false)
    expect(isNegativeMoney('junk')).toBe(false)
  })
})

describe('sumMoney (the one exception to no money math)', () => {
  it('sums exactly in integer cents', () => {
    // Floats would give 0.30000000000000004.
    expect(sumMoney(['0.10', '0.20'])).toBe('0.30')
    expect(sumMoney(['-10.10', '-20.20', '-0.05'])).toBe('-30.35')
  })

  it('handles mixed signs, zero and empty input', () => {
    expect(sumMoney(['-100.00', '100.00'])).toBe('0.00')
    expect(sumMoney(['-100.00', '25.50'])).toBe('-74.50')
    expect(sumMoney([])).toBe('0.00')
  })

  it('stays exact beyond what a float can hold', () => {
    expect(sumMoney(['9007199254740993.10', '0.01'])).toBe(
      '9007199254740993.11',
    )
    expect(sumMoney(['-9007199254740993.10', '-9007199254740993.10'])).toBe(
      '-18014398509481986.20',
    )
  })

  it('accepts whole numbers and one decimal', () => {
    expect(sumMoney(['5', '2.5'])).toBe('7.50')
  })

  it('refuses anything that is not money instead of guessing', () => {
    expect(() => sumMoney(['abc'])).toThrow()
    expect(() => sumMoney(['1.005'])).toThrow()
    expect(() => sumMoney([''])).toThrow()
  })

  it('never converts to a number', () => {
    const spy = vi.spyOn(globalThis, 'parseFloat')
    const numberSpy = vi.spyOn(Number, 'parseFloat')
    sumMoney(['-1.10', '2.20'])
    expect(spy).not.toHaveBeenCalled()
    expect(numberSpy).not.toHaveBeenCalled()
  })
})

describe('month and short date labels', () => {
  it('formats from the parts', () => {
    expect(formatMonth('2026-06')).toBe('Jun 2026')
    expect(formatMonthShort('2026-06')).toBe('Jun')
    expect(formatDateShort('2026-06-05')).toBe('Jun 5')
    expect(formatMonth('2026-13')).toBe('—')
    expect(formatDateShort('nope')).toBe('—')
  })
})

describe('isZeroMoney', () => {
  it('is true only for a zero decimal', () => {
    for (const v of ['0.00', '-0.00', '0', '000.000']) {
      expect(isZeroMoney(v)).toBe(true)
    }
    for (const v of ['0.01', '-0.01', '10.00', '', 'abc', '$0.00', '0.0.0']) {
      expect(isZeroMoney(v)).toBe(false)
    }
  })
})
