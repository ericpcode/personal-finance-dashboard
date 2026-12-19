import { describe, expect, it } from 'vitest'
import {
  bucketForAccountType,
  debtClassForAccountType,
  investmentClassForAccountType,
  totalsFromBalances,
} from './netWorth.js'

describe('bucketForAccountType', () => {
  it('maps every account type', () => {
    expect(bucketForAccountType('checking')).toBe('cash')
    expect(bucketForAccountType('savings')).toBe('cash')
    expect(bucketForAccountType('brokerage')).toBe('investments')
    expect(bucketForAccountType('retirement')).toBe('investments')
    expect(bucketForAccountType('crypto')).toBe('investments')
    expect(bucketForAccountType('investment_other')).toBe('investments')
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
      investments_liquid: '5000.00',
      investments_retirement: '0.00',
      investments_other: '0.00',
      liquid_assets: '8000.30',
      total_assets: '8000.30',
      credit_debt: '-1300.05',
      credit_card_owed: '300.05',
      loan_owed: '1000.00',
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

describe('investmentClassForAccountType', () => {
  it('splits investment account types three ways, and nothing else', () => {
    expect(investmentClassForAccountType('brokerage')).toBe('liquid')
    expect(investmentClassForAccountType('crypto')).toBe('liquid')
    expect(investmentClassForAccountType('retirement')).toBe('retirement')
    expect(investmentClassForAccountType('investment_other')).toBe('other')
    for (const t of ['checking', 'savings', 'credit', 'loan', 'other', 'x']) {
      expect(investmentClassForAccountType(t)).toBeNull()
    }
  })
})

describe('the investment split', () => {
  const items = [
    { type: 'checking', balance: '1000.10' },
    { type: 'savings', balance: '200.20' },
    { type: 'brokerage', balance: '5000.01' },
    { type: 'crypto', balance: '300.02' },
    { type: 'retirement', balance: '40000.03' },
    { type: 'retirement', balance: '0.07' },
    { type: 'investment_other', balance: '900.09' },
    { type: 'credit', balance: '-300.05' },
    { type: 'other', balance: '77777.77' },
  ]

  it('gives each part, and liquid_assets without debt', () => {
    const t = totalsFromBalances(items)
    expect(t.investments_liquid).toBe('5300.03')
    expect(t.investments_retirement).toBe('40000.10')
    expect(t.investments_other).toBe('900.09')
    expect(t.liquid_assets).toBe('6500.33') // 1200.30 cash + 5300.03
  })

  it('the parts add up to the investments total, to the cent', () => {
    const t = totalsFromBalances(items)
    expect(t.investments).toBe('46200.22')
    const cents = (v: string) => Math.round(Number(v) * 100)
    expect(
      cents(t.investments_liquid) +
        cents(t.investments_retirement) +
        cents(t.investments_other),
    ).toBe(cents(t.investments))
  })

  it('keeps liquid as cash after debt, unchanged', () => {
    const t = totalsFromBalances(items)
    expect(t.liquid).toBe('900.25') // 1200.30 cash - 300.05 debt
    expect(t.total_assets).toBe('47400.52') // cash + all investments
    expect(t.net_worth).toBe('47100.47')
  })

  it('is exact where floating point is not', () => {
    const t = totalsFromBalances([
      { type: 'brokerage', balance: '0.10' },
      { type: 'crypto', balance: '0.20' },
      { type: 'retirement', balance: '0.10' },
      { type: 'investment_other', balance: '0.20' },
    ])
    expect(t.investments_liquid).toBe('0.30')
    expect(t.investments).toBe('0.60')
  })

  it('an empty list is all zeros, and a negative part stays negative', () => {
    const z = totalsFromBalances([])
    expect([
      z.investments_liquid,
      z.investments_retirement,
      z.investments_other,
      z.liquid_assets,
    ]).toEqual(['0.00', '0.00', '0.00', '0.00'])
    expect(
      totalsFromBalances([{ type: 'brokerage', balance: '-5.00' }]).investments,
    ).toBe('-5.00')
  })
})

describe('debtClassForAccountType', () => {
  it('tells credit cards from loans, and nothing else', () => {
    expect(debtClassForAccountType('credit')).toBe('credit_card')
    expect(debtClassForAccountType('loan')).toBe('loan')
    for (const t of ['checking', 'brokerage', 'other', 'x']) {
      expect(debtClassForAccountType(t)).toBeNull()
    }
  })
})

describe('what is owed on cards and loans', () => {
  const cents = (v: string) => {
    const [whole, frac = ''] = v.replace('-', '').split('.')
    const n = Number(whole) * 100 + Number(frac.padEnd(2, '0'))
    return v.startsWith('-') ? -n : n
  }
  const items = [
    { type: 'checking', balance: '900.10' },
    { type: 'brokerage', balance: '5000.00' },
    { type: 'credit', balance: '-250.25' },
    { type: 'credit', balance: '-0.30' },
    { type: 'loan', balance: '-8000.07' },
    { type: 'other', balance: '-999.99' },
  ]

  it('shows owed amounts as positive numbers', () => {
    const t = totalsFromBalances(items)
    expect(t.credit_card_owed).toBe('250.55')
    expect(t.loan_owed).toBe('8000.07')
  })

  it('splits credit_debt exactly: card owed + loan owed = -credit_debt', () => {
    const t = totalsFromBalances(items)
    expect(t.credit_debt).toBe('-8250.62')
    expect(cents(t.credit_card_owed) + cents(t.loan_owed)).toBe(
      -cents(t.credit_debt),
    )
  })

  it('leaves credit_debt, net_worth, total_assets and liquid as they were', () => {
    const t = totalsFromBalances(items)
    expect(t.total_assets).toBe('5900.10')
    expect(t.net_worth).toBe('-2350.52')
    expect(cents(t.net_worth)).toBe(
      cents(t.total_assets) + cents(t.credit_debt),
    )
    // liquid is cash after ALL debt, loans included.
    expect(t.liquid).toBe('-7350.52')
  })

  it('shows an overpaid card as a negative owed figure, without clamping', () => {
    const t = totalsFromBalances([
      { type: 'credit', balance: '40.00' }, // overpaid: stored positive
      { type: 'credit', balance: '-15.50' },
    ])
    expect(t.credit_card_owed).toBe('-24.50')
    expect(t.credit_debt).toBe('24.50')
    expect(t.net_worth).toBe('24.50')
  })

  it('an overpaid card offsets another, and a net credit never shows as -0.00', () => {
    expect(
      totalsFromBalances([
        { type: 'credit', balance: '10.00' },
        { type: 'credit', balance: '-10.00' },
      ]).credit_card_owed,
    ).toBe('0.00')
  })

  it('no cards or loans: both are 0.00', () => {
    const t = totalsFromBalances([{ type: 'checking', balance: '5.00' }])
    expect([t.credit_card_owed, t.loan_owed]).toEqual(['0.00', '0.00'])
    expect(totalsFromBalances([]).credit_card_owed).toBe('0.00')
  })

  it('a zero-balance card is zero, and a loan never lands in the card figure', () => {
    const t = totalsFromBalances([
      { type: 'credit', balance: '0.00' },
      { type: 'loan', balance: '-100.00' },
    ])
    expect(t.credit_card_owed).toBe('0.00')
    expect(t.loan_owed).toBe('100.00')
  })

  it('is exact where floating point is not', () => {
    const t = totalsFromBalances([
      { type: 'credit', balance: '-0.10' },
      { type: 'credit', balance: '-0.20' },
    ])
    expect(t.credit_card_owed).toBe('0.30')
  })

  it('ignores a card with no balance', () => {
    expect(
      totalsFromBalances([{ type: 'credit', balance: null }]).credit_card_owed,
    ).toBe('0.00')
  })
})
