import { describe, expect, it } from 'vitest'
import { freshness, pricesDiffer } from './freshness.ts'

const SYNCED = '2026-06-15T10:05:00.000Z'
const T1 = '2026-06-15T14:32:00.000Z'
const T2 = '2026-06-15T14:40:00.000Z'

describe('freshness', () => {
  it('prefers the price time, labelled as such', () => {
    expect(freshness({ synced_at: SYNCED, prices_as_of: T1 })).toEqual({
      label: 'Prices as of',
      value: T1,
    })
  })

  it('falls back to the sync time (old rows, mixed prices)', () => {
    expect(freshness({ synced_at: SYNCED, prices_as_of: null })).toEqual({
      label: 'Last synced',
      value: SYNCED,
    })
  })
})

describe('pricesDiffer', () => {
  const p = (price: string | null, price_as_of: string | null) => ({
    price,
    price_as_of,
  })

  it('is false when every priced position shares one time, or none has one', () => {
    expect(pricesDiffer([p('1', T1), p('2', T1)])).toBe(false)
    expect(pricesDiffer([p('1', null), p('2', null)])).toBe(false)
    expect(pricesDiffer([])).toBe(false)
    // Unpriced positions do not count.
    expect(pricesDiffer([p('1', T1), p(null, null)])).toBe(false)
  })

  it('is true when times differ, or some priced positions have none', () => {
    expect(pricesDiffer([p('1', T1), p('2', T2)])).toBe(true)
    expect(pricesDiffer([p('1', T1), p('2', null)])).toBe(true)
  })
})
