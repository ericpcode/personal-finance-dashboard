import { describe, expect, it } from 'vitest'
import {
  compileRules,
  firstMatchingRule,
  safeRegex,
  type RuleInput,
  type RuleTarget,
} from './rules.js'

function rule(
  id: string,
  priority: number,
  extra: Partial<RuleInput> = {},
): RuleInput {
  return {
    id,
    priority,
    matchField: 'description',
    matchType: 'contains',
    pattern: 'ACME',
    accountId: null,
    minAmount: null,
    maxAmount: null,
    categoryId: `cat-${id}`,
    flowType: null,
    isActive: true,
    ...extra,
  }
}

const target = (extra: Partial<RuleTarget> = {}): RuleTarget => ({
  accountId: 'acct-1',
  cents: -150000,
  description: 'ACME LANDLORD PAYMENT',
  merchant: null,
  ...extra,
})

const match = (rules: RuleInput[], t = target()) =>
  firstMatchingRule(compileRules(rules).compiled, t)?.id

describe('category rules', () => {
  it('applies in ascending priority; first match wins', () => {
    expect(match([rule('late', 20), rule('early', 10)])).toBe('early')
    expect(match([rule('miss', 1, { pattern: 'NOPE' }), rule('hit', 5)])).toBe(
      'hit',
    )
  })

  it('breaks priority ties by id, deterministically', () => {
    expect(match([rule('b', 1), rule('a', 1)])).toBe('a')
  })

  it('matches contains, equals, and regex, case-insensitively', () => {
    expect(match([rule('c', 1, { pattern: 'acme land' })])).toBe('c')
    expect(
      match([
        rule('e', 1, {
          matchType: 'equals',
          pattern: 'acme landlord payment ',
        }),
      ]),
    ).toBe('e')
    expect(
      match([rule('e2', 1, { matchType: 'equals', pattern: 'ACME' })]),
    ).toBeUndefined()
    expect(
      match([
        rule('r', 1, { matchType: 'regex', pattern: '^acme\\s+landlord' }),
      ]),
    ).toBe('r')
  })

  it('matches the merchant field, which can be null', () => {
    const r = rule('m', 1, { matchField: 'merchant', pattern: 'Fake Shop' })
    expect(match([r])).toBeUndefined()
    expect(match([r], target({ merchant: 'FAKE SHOP 42' }))).toBe('m')
  })

  it('honors the account filter', () => {
    expect(match([rule('a', 1, { accountId: 'acct-2' })])).toBeUndefined()
    expect(match([rule('a', 1, { accountId: 'acct-1' })])).toBe('a')
  })

  it('uses signed, inclusive amount ranges', () => {
    // Spending is negative: -1500.00 is within [-2000.00, -1000.00].
    const inRange = rule('in', 1, {
      minAmount: '-2000.00',
      maxAmount: '-1000.00',
    })
    expect(match([inRange])).toBe('in')
    expect(match([inRange], target({ cents: -100000 }))).toBe('in')
    expect(match([inRange], target({ cents: -200000 }))).toBe('in')
    expect(match([inRange], target({ cents: -99999 }))).toBeUndefined()
    // A positive range never matches money out.
    expect(match([rule('pos', 1, { minAmount: '1000.00' })])).toBeUndefined()
    expect(match([rule('max', 1, { maxAmount: '0.00' })])).toBe('max')
  })

  it('skips inactive rules', () => {
    expect(match([rule('off', 1, { isActive: false })])).toBeUndefined()
  })

  it('skips and counts invalid or unsafe regexes', () => {
    const { compiled, invalid } = compileRules([
      rule('bad', 1, { matchType: 'regex', pattern: '(unclosed' }),
      rule('nested', 2, { matchType: 'regex', pattern: '(a+)+$' }),
      rule('backref', 3, { matchType: 'regex', pattern: '(a)\\1' }),
      rule('long', 4, { matchType: 'regex', pattern: 'a'.repeat(201) }),
      rule('empty', 5, { pattern: '   ' }),
      rule('ok', 6),
    ])
    expect(invalid).toBe(5)
    expect(compiled.map((r) => r.id)).toEqual(['ok'])
  })

  it('safeRegex accepts ordinary patterns', () => {
    expect(safeRegex('^ACME (RENT|LEASE)\\b')).not.toBeNull()
    expect(safeRegex('\\d{4}')).not.toBeNull()
  })
})
