import { describe, expect, it } from 'vitest'
import { compareDecimal, formatPrice, formatQuantity } from './decimal.ts'

describe('formatQuantity', () => {
  it.each([
    ['10.00000000', '10'],
    ['0.12345678', '0.12345678'],
    ['0.00000001', '0.00000001'],
    ['1234567.50000000', '1,234,567.5'],
    ['1000', '1,000'],
    ['007.50', '7.5'],
    ['0', '0'],
    ['0.00000000', '0'],
    ['-0.00', '0'],
    ['-5.50', '-5.5'],
    ['-1234.00000000', '-1,234'],
  ])('%s → %s', (input, expected) => {
    expect(formatQuantity(input)).toBe(expected)
  })

  it('keeps every digit of a huge value, with no rounding or exponent', () => {
    expect(formatQuantity('123456789012345678901234567890.12345678')).toBe(
      '123,456,789,012,345,678,901,234,567,890.12345678',
    )
    expect(formatQuantity('9007199254740993.00000001')).toBe(
      '9,007,199,254,740,993.00000001',
    )
  })

  it.each(['', 'abc', '1e5', '1,000', '.5', '5.', 'NaN', '--1'])(
    'shows a dash for %j',
    (bad) => {
      expect(formatQuantity(bad)).toBe('—')
    },
  )
})

describe('formatPrice', () => {
  it.each([
    ['100.00000000', '$100.00'],
    ['100.5', '$100.50'],
    ['100', '$100.00'],
    ['0.12345678', '$0.12345678'],
    ['0.10000000', '$0.10'],
    ['0.00000001', '$0.00000001'],
    ['1234.56000000', '$1,234.56'],
    ['0', '$0.00'],
    ['-0.00', '$0.00'],
    ['-2.5', '-$2.50'],
  ])('%s → %s', (input, expected) => {
    expect(formatPrice(input)).toBe(expected)
  })

  it('keeps every digit of a huge price', () => {
    expect(formatPrice('98765432109876543210.12345678')).toBe(
      '$98,765,432,109,876,543,210.12345678',
    )
  })

  it('shows a dash for something that is not a decimal', () => {
    expect(formatPrice('abc')).toBe('—')
    expect(formatPrice('')).toBe('—')
  })
})

describe('compareDecimal', () => {
  it('compares values with different numbers of decimals', () => {
    expect(compareDecimal('9.99', '10.00')).toBe(-1)
    expect(compareDecimal('10.00', '9.99')).toBe(1)
    expect(compareDecimal('9.9', '9.99')).toBe(-1)
    expect(compareDecimal('0.5', '0.49999999')).toBe(1)
    expect(compareDecimal('2.1', '2.10000001')).toBe(-1)
  })

  it('ties values that are the same number written differently', () => {
    expect(compareDecimal('100.5', '100.50')).toBe(0)
    expect(compareDecimal('100.50', '100.5')).toBe(0)
    expect(compareDecimal('100', '100.00000000')).toBe(0)
    expect(compareDecimal('0.10', '0.1')).toBe(0)
  })

  it('ignores leading zeros', () => {
    expect(compareDecimal('007.5', '7.5')).toBe(0)
    expect(compareDecimal('0010', '9')).toBe(1)
    expect(compareDecimal('09', '10')).toBe(-1)
    expect(compareDecimal('000', '0')).toBe(0)
  })

  it('is exact for very long fractional parts', () => {
    const a = '1.00000000000000000000000000000001'
    const b = '1.00000000000000000000000000000002'
    expect(compareDecimal(a, b)).toBe(-1)
    expect(compareDecimal(b, a)).toBe(1)
    expect(compareDecimal(a, '1.0000000000000000000000000000000100')).toBe(0)
    // Doubles cannot tell these apart; the comparison can.
    expect(Number(a) === Number(b)).toBe(true)
  })

  it('is exact for very large whole parts', () => {
    expect(compareDecimal('9007199254740993', '9007199254740992')).toBe(1)
    expect(
      compareDecimal('123456789012345678901234567890', '99999999999999999999'),
    ).toBe(1)
  })

  it('treats every spelling of zero as equal', () => {
    expect(compareDecimal('0', '0.00')).toBe(0)
    expect(compareDecimal('0.00000000', '0')).toBe(0)
    expect(compareDecimal('-0', '0')).toBe(0)
    expect(compareDecimal('-0.00', '0.00')).toBe(0)
  })

  it('puts zero between negatives and positives', () => {
    expect(compareDecimal('0', '0.00000001')).toBe(-1)
    expect(compareDecimal('0.00000001', '0')).toBe(1)
    expect(compareDecimal('0', '-0.00000001')).toBe(1)
    expect(compareDecimal('-0.01', '0')).toBe(-1)
  })

  it('orders negatives by magnitude, reversed', () => {
    expect(compareDecimal('-1', '-2')).toBe(1)
    expect(compareDecimal('-2', '-1')).toBe(-1)
    expect(compareDecimal('-10.00', '-9.99')).toBe(-1)
    expect(compareDecimal('-1.5', '-1.50')).toBe(0)
    expect(compareDecimal('-0.1', '-0.09999999')).toBe(-1)
  })

  it('any negative is below any positive', () => {
    expect(compareDecimal('-1000000', '0.01')).toBe(-1)
    expect(compareDecimal('0.01', '-1000000')).toBe(1)
  })

  it('is antisymmetric', () => {
    const values = ['-5', '-0.5', '0', '0.5', '0.50000001', '5', '10.00']
    for (const a of values) {
      for (const b of values) {
        const forward = compareDecimal(a, b)
        const backward = compareDecimal(b, a)
        expect(forward === 0 ? 0 : -forward).toBe(backward)
      }
    }
  })

  it('throws on something that is not a decimal', () => {
    expect(() => compareDecimal('abc', '1')).toThrow()
    expect(() => compareDecimal('1', '')).toThrow()
  })
})
