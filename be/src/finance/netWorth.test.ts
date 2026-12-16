import { describe, expect, it } from 'vitest'
import { bucketForAccountType, totalsFromBalances } from './netWorth.js'

describe('bucketForAccountType', () => {
  it('maps every account type', () => {
    expect(bucketForAccountType('checking')).toBe('cash')
    expect(bucketForAccountType('savings')).toBe('cash')
    expect(bucketForAccountType('brokerage')).toBe('investments')
    expect(bucketForAccountType('retirement')).toBe('investments')
    expect(bucketForAccountType('crypto')).toBe('investments')
    expect(bucketForAccountType('credit')).toBe('credit_debt')
    expect(bucketForAccountType('loan')).toBe('credit_debt')
    expect(bucketForAccountType('other')).toBe('excluded')
    expect(bucketForAccountType('something-new')).toBe('excluded')
  })
})

describe('totalsFromBalances', () => {
  it('adds buckets and derives the totals (debt is negative)', () => {
    expect(
      totalsFromBalances([
        { type: 'checking', balance: '1000.10' },
        { type: 'savings', balance: '2000.20' },
        { type: 'brokerage', balance: '5000.00' },
        { type: 'credit', balance: '-300.05' },
        { type: 'loan', balance: '-1000.00' },
        { type: 'other', balance: '999.99' },
      ]),
    ).toEqual({
      cash: '3000.30',
      investments: '5000.00',
      total_assets: '8000.30',
      credit_debt: '-1300.05',
      net_worth: '6700.25',
      liquid: '1700.25',
    })
  })

  it('is exact where floating point is not', () => {
    // 0.1 + 0.2 in floats is 0.30000000000000004.
    expect(
      totalsFromBalances([
        { type: 'checking', balance: '0.10' },
        { type: 'checking', balance: '0.20' },
      ]).cash,
    ).toBe('0.30')
  })

  it('ignores accounts with no balance and handles an empty list', () => {
    expect(
      totalsFromBalances([{ type: 'checking', balance: null }]).net_worth,
    ).toBe('0.00')
    expect(totalsFromBalances([]).liquid).toBe('0.00')
  })

  it('can go negative', () => {
    const t = totalsFromBalances([
      { type: 'checking', balance: '10.00' },
      { type: 'credit', balance: '-50.00' },
    ])
    expect(t.net_worth).toBe('-40.00')
    expect(t.liquid).toBe('-40.00')
  })
})
