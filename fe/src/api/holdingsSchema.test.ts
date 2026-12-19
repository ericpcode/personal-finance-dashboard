import { describe, expect, it } from 'vitest'
import { holdingsSchema } from './schemas.ts'

// Fake values only.
const position = {
  symbol: 'FAKEA',
  security_name: 'Fake Corp A',
  security_type: 'equity',
  quantity: '1.00000000',
  price: '10.00000000',
  market_value: '10.00',
  cost_basis: null,
  price_as_of: '2026-06-15T14:32:00.000Z',
}
const account = {
  account_id: 'acct-1',
  account_name: 'Fake Brokerage',
  institution: 'Fake Bank',
  account_type: 'brokerage',
  as_of: '2026-06-15',
  synced_at: '2026-06-15T10:05:00.000Z',
  prices_as_of: '2026-06-15T14:32:00.000Z',
  total_market_value: '10.00',
  unpriced: 0,
  positions: [position],
}
const withAccount = (over: object) => ({
  total_market_value: '10.00',
  accounts: [{ ...account, ...over }],
})
const withPosition = (over: object) =>
  withAccount({ positions: [{ ...position, ...over }] })

describe('holdingsSchema: times', () => {
  it('accepts the times, and null price times', () => {
    expect(holdingsSchema.safeParse(withAccount({})).success).toBe(true)
    expect(
      holdingsSchema.safeParse(withAccount({ prices_as_of: null })).success,
    ).toBe(true)
    expect(
      holdingsSchema.safeParse(withPosition({ price_as_of: null })).success,
    ).toBe(true)
  })

  it('requires every time field (null is fine, missing is not)', () => {
    for (const field of ['synced_at', 'prices_as_of']) {
      expect(
        holdingsSchema.safeParse(withAccount({ [field]: undefined })).success,
      ).toBe(false)
    }
    expect(
      holdingsSchema.safeParse(withPosition({ price_as_of: undefined }))
        .success,
    ).toBe(false)
    // synced_at is never null.
    expect(
      holdingsSchema.safeParse(withAccount({ synced_at: null })).success,
    ).toBe(false)
  })

  it.each(['2026-06-15', '2026-06-15T14:32:00+02:00', '2026-06-15 14:32', ''])(
    'rejects %j as a time',
    (bad) => {
      expect(
        holdingsSchema.safeParse(withAccount({ synced_at: bad })).success,
      ).toBe(false)
    },
  )
})
