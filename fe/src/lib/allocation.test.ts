import { describe, expect, it } from 'vitest'
import {
  allocate,
  centsOf,
  percentText,
  shareUnits,
  type AllocationInput,
} from './allocation.ts'

const inputs = (...amounts: string[]): AllocationInput[] =>
  amounts.map((amount, i) => ({ key: `k${i}`, label: `Slice ${i}`, amount }))
const units = (...cents: number[]) => shareUnits(cents.map(BigInt))
const sum = (u: bigint[]) => u.reduce((a, b) => a + b, 0n)

describe('centsOf', () => {
  it('reads money strings exactly', () => {
    expect(centsOf('12.34')).toBe(1234n)
    expect(centsOf('0.05')).toBe(5n)
    expect(centsOf('7')).toBe(700n)
    expect(centsOf('7.1')).toBe(710n)
    expect(centsOf('-0.01')).toBe(-1n)
    expect(centsOf('999999999999.99')).toBe(99999999999999n)
  })
  it('refuses anything that is not money', () => {
    for (const bad of ['', 'abc', '1.234', '$5.00', '1e3', '--1', '1,000.00']) {
      expect(() => centsOf(bad)).toThrow()
    }
  })
})

describe('shareUnits (tenths of a percent, largest remainder)', () => {
  it('an even split of thirds gives 333, 333, 334 and totals 1000', () => {
    const u = units(100, 100, 100)
    expect(u).toEqual([334n, 333n, 333n]) // the tie goes to the earlier slice
    expect(sum(u)).toBe(1000n)
  })

  it('exact shares need no rounding', () => {
    expect(units(250, 250, 500)).toEqual([250n, 250n, 500n])
    expect(units(1, 1)).toEqual([500n, 500n])
  })

  it('sevenths: the leftovers go to the largest remainders', () => {
    const u = units(1, 1, 1, 1, 1, 1, 1)
    expect(sum(u)).toBe(1000n)
    // 1000 / 7 = 142.857: two slices round up... five do, to total 1000.
    expect(u.filter((x) => x === 143n)).toHaveLength(6)
    expect(u.filter((x) => x === 142n)).toHaveLength(1)
  })

  it('rounds the biggest remainder up, not the biggest amount', () => {
    // Exact shares: 33.33, 33.33, 33.33... use uneven amounts instead.
    // 3 of 8 = 375.0, 3 of 8 = 375.0, 2 of 8 = 250.0 (exact); try 5, 5, 1:
    // 5/11 = 454.54, 5/11 = 454.54, 1/11 = 90.9 -> floors 454, 454, 90 (998).
    // Two leftovers: remainders 6/11, 6/11, 10/11 -> the small slice, then the first.
    const u = units(5, 5, 1)
    expect(u).toEqual([455n, 454n, 91n])
    expect(sum(u)).toBe(1000n)
  })

  it('ties on the remainder go to the larger amount, then the earlier slice', () => {
    // Two slices with equal remainders: the larger amount wins the extra unit.
    const u = units(1, 2) // 333.33 / 666.66 -> 333, 666, one left: remainders 1/3 vs 2/3
    expect(u).toEqual([333n, 667n])
    const same = units(1, 1, 1)
    expect(same[0]).toBe(334n)
  })

  it('a tie on the remainder goes to the larger amount even when it comes later', () => {
    // 800 and 1500 of 3500 both leave a remainder of .571; the larger one,
    // listed second, gets the extra tenth. 1000 (.714) takes the first.
    const u = units(800, 1500, 1000, 200)
    expect(u).toEqual([228n, 429n, 286n, 57n])
    expect(sum(u)).toBe(1000n)
  })

  it('always totals exactly 1000 across many awkward splits', () => {
    let seed = 12345
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed
    }
    for (let round = 0; round < 500; round++) {
      const n = 1 + (next() % 6)
      const cents = Array.from({ length: n }, () => BigInt(next() % 1_000_000))
      if (cents.every((c) => c === 0n)) continue
      const u = shareUnits(cents)
      expect(sum(u), cents.join(',')).toBe(1000n)
      // Each is within one unit of its exact share.
      const total = cents.reduce((a, b) => a + b, 0n)
      u.forEach((x, i) => {
        const exact = (cents[i]! * 1000n) / total
        expect(x === exact || x === exact + 1n).toBe(true)
      })
    }
  })

  it('works on large cents without losing precision', () => {
    const big = 99_999_999_999_999n
    const u = shareUnits([big, big, big])
    expect(sum(u)).toBe(1000n)
  })

  it('a zero amount gets zero units, and a lone slice gets all 1000', () => {
    expect(units(0, 100)).toEqual([0n, 1000n])
    expect(units(500)).toEqual([1000n])
  })

  it('refuses negative amounts and an empty total', () => {
    expect(() => units(-1, 5)).toThrow()
    expect(() => units(0, 0)).toThrow()
    expect(() => shareUnits([])).toThrow()
  })
})

describe('percentText', () => {
  it('writes one decimal', () => {
    expect(percentText(333n, 1n)).toBe('33.3%')
    expect(percentText(1000n, 1n)).toBe('100.0%')
    expect(percentText(5n, 1n)).toBe('0.5%')
    expect(percentText(10n, 1n)).toBe('1.0%')
  })
  it('"<0.1%" for a non-zero amount under a tenth, "0.0%" for zero', () => {
    expect(percentText(0n, 1n)).toBe('<0.1%')
    expect(percentText(0n, 0n)).toBe('0.0%')
  })
})

describe('allocate', () => {
  const total = (a: ReturnType<typeof allocate>) =>
    a.kind === 'ok' ? sum(a.slices.map((s) => s.units)) : null

  it('splits amounts, and the shown percentages total exactly 100.0', () => {
    const result = allocate(inputs('100.00', '100.00', '100.00'))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.slices.map((s) => s.percent)).toEqual([
      '33.4%',
      '33.3%',
      '33.3%',
    ])
    expect(total(result)).toBe(1000n)
    // Add up the text itself, in tenths, with no floats.
    const tenths = result.slices
      .map((s) => BigInt(s.percent.replace('.', '').replace('%', '')))
      .reduce((a, b) => a + b, 0n)
    expect(tenths).toBe(1000n)
  })

  it('keeps the labels, keys and original amount strings', () => {
    const result = allocate([
      { key: 'cash', label: 'Cash', amount: '12500.00' },
      { key: 'liquid', label: 'Liquid investments', amount: '30000.00' },
    ])
    expect(result).toMatchObject({
      kind: 'ok',
      slices: [
        { key: 'cash', label: 'Cash', amount: '12500.00', percent: '29.4%' },
        { key: 'liquid', amount: '30000.00', percent: '70.6%' },
      ],
    })
  })

  it('a zero bucket shows 0.0%, a tiny one "<0.1%", and the rest still total 100.0', () => {
    const result = allocate(inputs('0.00', '0.01', '99999.99'))
    if (result.kind !== 'ok') throw new Error('expected a split')
    expect(result.slices.map((s) => s.percent)).toEqual([
      '0.0%',
      '<0.1%',
      '100.0%',
    ])
    expect(total(result)).toBe(1000n)
  })

  it('rounds an awkward mix to exactly 100.0', () => {
    const result = allocate(inputs('1234.56', '7890.12', '345.67', '0.89'))
    if (result.kind !== 'ok') throw new Error('expected a split')
    expect(total(result)).toBe(1000n)
  })

  it('is empty when any amount is negative', () => {
    expect(allocate(inputs('500.00', '-0.01', '10.00'))).toEqual({
      kind: 'empty',
      reason: 'negative',
    })
  })

  it('is empty when everything is zero', () => {
    expect(allocate(inputs('0.00', '0.00'))).toEqual({
      kind: 'empty',
      reason: 'zero',
    })
    expect(allocate([])).toEqual({ kind: 'empty', reason: 'zero' })
  })

  it('negative wins over zero, so an overdrawn account is not hidden', () => {
    expect(allocate(inputs('0.00', '-5.00'))).toMatchObject({
      reason: 'negative',
    })
  })
})
