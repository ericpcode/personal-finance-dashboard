import { describe, expect, it } from 'vitest'
import { historyFixture, netWorthFixture } from '@/test/fixtures.ts'
import { netWorthHistorySchema, netWorthSchema } from './schemas.ts'

/** The new fields are required: the api and the web app ship together. */
describe('net worth schema: credit card and loan fields', () => {
  it('accepts a full response', () => {
    expect(netWorthSchema.parse(netWorthFixture)).toMatchObject({
      credit_card_owed: '250.00',
      loan_owed: '150.00',
      credit_card_as_of: '2026-06-14',
    })
  })

  it.each(['credit_card_owed', 'loan_owed', 'credit_card_as_of'])(
    'rejects a response without %s',
    (field) => {
      const { [field as keyof typeof netWorthFixture]: _omit, ...rest } =
        netWorthFixture
      void _omit
      expect(netWorthSchema.safeParse(rest).success).toBe(false)
    },
  )

  it('allows credit_card_as_of to be null (no cards), but not missing', () => {
    expect(
      netWorthSchema.safeParse({ ...netWorthFixture, credit_card_as_of: null })
        .success,
    ).toBe(true)
    expect(
      netWorthSchema.safeParse({
        ...netWorthFixture,
        credit_card_as_of: undefined,
      }).success,
    ).toBe(false)
  })

  it('takes money as a two-decimal string, negative allowed (overpaid)', () => {
    for (const ok of ['0.00', '250.00', '-30.00']) {
      expect(
        netWorthSchema.safeParse({ ...netWorthFixture, credit_card_owed: ok })
          .success,
        ok,
      ).toBe(true)
    }
    for (const bad of [250, '250', '250.5', '$250.00', null, '']) {
      expect(
        netWorthSchema.safeParse({ ...netWorthFixture, credit_card_owed: bad })
          .success,
        String(bad),
      ).toBe(false)
    }
  })

  it('rejects a malformed as-of date', () => {
    for (const bad of ['06/14/2026', '2026-6-14', 20260614]) {
      expect(
        netWorthSchema.safeParse({ ...netWorthFixture, credit_card_as_of: bad })
          .success,
      ).toBe(false)
    }
  })
})

describe('net worth history schema: credit card and loan fields', () => {
  it('accepts points that carry them', () => {
    expect(netWorthHistorySchema.safeParse(historyFixture(3)).success).toBe(
      true,
    )
  })

  it.each(['credit_card_owed', 'loan_owed'])(
    'rejects a point without %s',
    (field) => {
      const history = historyFixture(2)
      const point = { ...history.points[0] } as Record<string, unknown>
      delete point[field]
      expect(
        netWorthHistorySchema.safeParse({
          ...history,
          points: [point, history.points[1]],
        }).success,
      ).toBe(false)
    },
  )

  it('does not take credit_card_as_of (a history point has its own date)', () => {
    const history = historyFixture(1)
    const parsed = netWorthHistorySchema.parse(history)
    expect(parsed.points[0]).not.toHaveProperty('credit_card_as_of')
  })
})

describe('net worth schema: per-account card fields', () => {
  const card = netWorthFixture.accounts[1]!
  const parse = (over: Record<string, unknown>) =>
    netWorthSchema.safeParse({
      ...netWorthFixture,
      accounts: [{ ...card, ...over }],
    }).success

  it('accepts the fixture and a null due date', () => {
    expect(parse({})).toBe(true)
    expect(parse({ next_due_date: null, days_until_due: null })).toBe(true)
    expect(parse({ owed: '-5.00' })).toBe(true)
  })

  it.each(['owed', 'next_due_date', 'days_until_due'])(
    'requires %s on every account',
    (field) => {
      const row: Record<string, unknown> = { ...card }
      delete row[field]
      expect(
        netWorthSchema.safeParse({ ...netWorthFixture, accounts: [row] })
          .success,
      ).toBe(false)
    },
  )

  it('rejects a malformed date or a bad days count', () => {
    expect(parse({ next_due_date: '06/18/2026' })).toBe(false)
    expect(parse({ days_until_due: -1 })).toBe(false)
    expect(parse({ days_until_due: 1.5 })).toBe(false)
    expect(parse({ days_until_due: '3' })).toBe(false)
    expect(parse({ owed: 250 })).toBe(false)
  })
})
