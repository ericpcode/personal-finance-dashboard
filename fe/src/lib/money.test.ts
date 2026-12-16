import { describe, expect, it, vi } from 'vitest'
import { formatDate, formatMoney, isMoneyString } from './money.ts'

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
