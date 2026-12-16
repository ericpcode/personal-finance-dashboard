import { describe, expect, it } from 'vitest'
import { compactAxisLabel, toChartNumber } from './chartNumber.ts'

describe('toChartNumber', () => {
  it('converts a money string for plotting', () => {
    expect(toChartNumber('1234.50')).toBe(1234.5)
    expect(toChartNumber('-12.00')).toBe(-12)
  })
})

describe('compactAxisLabel', () => {
  it('abbreviates thousands and millions', () => {
    expect(compactAxisLabel(0)).toBe('$0')
    expect(compactAxisLabel(950)).toBe('$950')
    expect(compactAxisLabel(12000)).toBe('$12k')
    expect(compactAxisLabel(12500)).toBe('$12.5k')
    expect(compactAxisLabel(-3000)).toBe('-$3k')
    expect(compactAxisLabel(2_500_000)).toBe('$2.5M')
  })
})
