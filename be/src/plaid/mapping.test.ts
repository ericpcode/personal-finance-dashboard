import { describe, expect, it } from 'vitest'
import {
  balanceAmount,
  centsToMoneyString,
  lastFour,
  mapAccountType,
  mapHoldings,
  mapHoldingsDetailed,
  mapTradeType,
  mapTransaction,
  plaidNumberToCents,
  plaidNumberToDecimal8,
  priceDatetime,
  transactionAmount,
} from './mapping.js'

describe('money conversion', () => {
  it('formats exactly 2 decimals via integer cents', () => {
    expect(centsToMoneyString(0)).toBe('0.00')
    expect(centsToMoneyString(5)).toBe('0.05')
    expect(centsToMoneyString(-5)).toBe('-0.05')
    expect(centsToMoneyString(123456)).toBe('1234.56')
    expect(centsToMoneyString(-100)).toBe('-1.00')
  })

  it('rounds float noise to the right cent', () => {
    expect(plaidNumberToCents(1.005 * 100)).toBe(10050)
    expect(plaidNumberToCents(0.1 + 0.2)).toBe(30)
    expect(plaidNumberToCents(19.99)).toBe(1999)
    expect(transactionAmount(19.99)).toBe('-19.99')
  })

  it('flips transaction signs and never produces -0.00', () => {
    expect(transactionAmount(12.5)).toBe('-12.50')
    expect(transactionAmount(-12.5)).toBe('12.50')
    expect(transactionAmount(0)).toBe('0.00')
    expect(transactionAmount(-0)).toBe('0.00')
  })

  it('negates credit and loan balances, keeps the rest', () => {
    expect(balanceAmount('credit', 100.1)).toBe('-100.10')
    expect(balanceAmount('loan', 5000)).toBe('-5000.00')
    expect(balanceAmount('depository', 100.1)).toBe('100.10')
    expect(balanceAmount('investment', 42)).toBe('42.00')
    expect(balanceAmount('credit', 0)).toBe('0.00')
  })
})

describe('mapAccountType', () => {
  it.each([
    ['depository', 'checking', 'checking'],
    ['depository', 'savings', 'savings'],
    ['depository', 'money market', 'savings'],
    ['depository', 'cd', 'savings'],
    ['depository', 'paypal', 'checking'],
    ['depository', null, 'checking'],
    ['credit', 'credit card', 'credit'],
    ['investment', 'brokerage', 'brokerage'],
    ['investment', '401k', 'retirement'],
    ['investment', 'roth', 'retirement'],
    ['investment', 'ira', 'retirement'],
    ['investment', 'crypto exchange', 'crypto'],
    ['investment', null, 'investment_other'],
    ['brokerage', 'brokerage', 'brokerage'],
    ['brokerage', null, 'investment_other'],
    ['loan', 'mortgage', 'loan'],
    ['other', null, 'other'],
    ['something-new', 'whatever', 'other'],
  ])('%s / %s -> %s', (type, subtype, expected) => {
    expect(mapAccountType(type, subtype)).toBe(expected)
  })
})

/**
 * Every subtype Plaid documents for type "investment" (spelling and case as
 * on https://plaid.com/docs/api/accounts/), with where it must land. A new
 * Plaid subtype is not in this list, so it falls to investment_other (below).
 */
const PLAID_INVESTMENT_SUBTYPES: Record<string, string> = {
  '529': 'investment_other',
  '401a': 'retirement',
  '401k': 'retirement',
  '403B': 'retirement',
  '457b': 'retirement',
  '530a': 'investment_other',
  brokerage: 'brokerage',
  'cash isa': 'investment_other',
  'crypto exchange': 'crypto',
  'education savings account': 'investment_other',
  fhsa: 'investment_other',
  'fixed annuity': 'investment_other',
  gic: 'investment_other',
  'health reimbursement arrangement': 'investment_other',
  hsa: 'investment_other',
  ira: 'retirement',
  isa: 'investment_other',
  keogh: 'retirement',
  lif: 'retirement',
  'life insurance': 'investment_other',
  'line of credit': 'investment_other',
  lira: 'retirement',
  lrif: 'retirement',
  lrsp: 'retirement',
  'mutual fund': 'brokerage',
  'non-custodial wallet': 'crypto',
  'non-taxable brokerage account': 'brokerage',
  other: 'investment_other',
  'other annuity': 'investment_other',
  'other insurance': 'investment_other',
  pension: 'retirement',
  'prediction market': 'investment_other',
  prif: 'retirement',
  'profit sharing plan': 'retirement',
  qshr: 'investment_other',
  rdsp: 'investment_other',
  resp: 'investment_other',
  retirement: 'retirement',
  rlif: 'retirement',
  roth: 'retirement',
  'roth 401k': 'retirement',
  'roth 403B': 'retirement',
  'roth 457b': 'retirement',
  'roth pension': 'retirement',
  'roth profit sharing plan': 'retirement',
  'roth thrift savings plan': 'retirement',
  rrif: 'retirement',
  rrsp: 'retirement',
  sarsep: 'retirement',
  'sep ira': 'retirement',
  'simple ira': 'retirement',
  sipp: 'retirement',
  'stock plan': 'brokerage',
  tfsa: 'investment_other',
  'thrift savings plan': 'retirement',
  trust: 'investment_other',
  ugma: 'brokerage',
  utma: 'brokerage',
  'variable annuity': 'investment_other',
}

describe('mapAccountType: every Plaid investment subtype', () => {
  it('lists all 59 documented subtypes', () => {
    expect(Object.keys(PLAID_INVESTMENT_SUBTYPES)).toHaveLength(59)
  })

  it.each(Object.entries(PLAID_INVESTMENT_SUBTYPES))(
    'investment / %s -> %s',
    (subtype, expected) => {
      expect(mapAccountType('investment', subtype)).toBe(expected)
    },
  )

  it('ignores letter case and the old "brokerage" type name', () => {
    expect(mapAccountType('investment', '403b')).toBe('retirement')
    expect(mapAccountType('investment', 'ROTH 401K')).toBe('retirement')
    expect(mapAccountType('brokerage', '401k')).toBe('retirement')
    expect(mapAccountType('brokerage', 'Mutual Fund')).toBe('brokerage')
  })

  it('accepts a rollover IRA, even though Plaid reports it as "ira"', () => {
    expect(mapAccountType('investment', 'Rollover IRA')).toBe('retirement')
  })

  it('never counts an unknown, empty, or missing subtype as liquid or retirement', () => {
    for (const subtype of [
      null,
      undefined,
      '',
      ' ',
      'new-plaid-thing',
      '401k ',
    ]) {
      expect(mapAccountType('investment', subtype)).toBe('investment_other')
    }
  })

  it('does not change non-investment accounts', () => {
    // An HSA at a bank (depository) is still savings.
    expect(mapAccountType('depository', 'hsa')).toBe('savings')
    expect(mapAccountType('credit', 'hsa')).toBe('credit')
  })
})

describe('lastFour', () => {
  it('keeps exactly four digits, else null', () => {
    expect(lastFour('0000')).toBe('0000')
    expect(lastFour('123')).toBeNull()
    expect(lastFour('12345')).toBeNull()
    expect(lastFour('12a4')).toBeNull()
    expect(lastFour(null)).toBeNull()
    expect(lastFour(undefined)).toBeNull()
  })
})

describe('mapTransaction', () => {
  const base = {
    transaction_id: 'fake-tx-1',
    account_id: 'fake-acct-1',
    amount: 4.5,
    date: '2026-01-02',
    name: 'ACME FAKE CAFE',
    merchant_name: 'Acme Fake Cafe',
    pending: true,
    personal_finance_category: {
      primary: 'FOOD_AND_DRINK',
      detailed: 'FOOD_AND_DRINK_COFFEE',
    },
  }

  it('maps fields, flips sign, and joins the category', () => {
    // Cast: only the fields the mapper reads are populated.
    const m = mapTransaction(base as never)
    expect(m).toEqual({
      externalId: 'fake-tx-1',
      plaidAccountId: 'fake-acct-1',
      date: '2026-01-02',
      amount: '-4.50',
      description: 'ACME FAKE CAFE',
      merchant: 'Acme Fake Cafe',
      plaidCategory: 'FOOD_AND_DRINK > FOOD_AND_DRINK_COFFEE',
      pending: true,
      flowType: 'expense',
    })
  })

  it('is income only for the INCOME primary category', () => {
    const income = mapTransaction({
      ...base,
      amount: -1000,
      merchant_name: null,
      personal_finance_category: {
        primary: 'INCOME',
        detailed: 'INCOME_WAGES',
      },
    } as never)
    expect(income.flowType).toBe('income')
    expect(income.amount).toBe('1000.00')
    expect(income.merchant).toBeNull()
    expect(
      mapTransaction({ ...base, personal_finance_category: null } as never),
    ).toMatchObject({ flowType: 'expense', plaidCategory: null })
  })
})

describe('mapTradeType', () => {
  it.each([
    ['buy', 'buy', 'buy'],
    ['buy', 'buy to cover', 'buy'],
    ['sell', 'sell', 'sell'],
    ['sell', 'sell short', 'sell'],
    ['buy', 'dividend reinvestment', 'reinvest'],
    ['buy', 'interest reinvestment', 'reinvest'],
    ['buy', 'long-term capital gain reinvestment', 'reinvest'],
    ['cash', 'dividend', 'dividend'],
    ['cash', 'qualified dividend', 'dividend'],
    ['cash', 'non-qualified dividend', 'dividend'],
    ['cash', 'short-term capital gain', 'dividend'],
    ['cash', 'interest', 'interest'],
    ['cash', 'interest receivable', 'interest'],
    ['fee', 'account fee', 'fee'],
    ['fee', 'management fee', 'fee'],
    ['fee', 'tax withheld', 'fee'],
    ['cash', 'deposit', 'transfer'],
    ['cash', 'withdrawal', 'transfer'],
    ['cash', 'contribution', 'transfer'],
    ['cash', 'distribution', 'transfer'],
    ['transfer', 'transfer', 'transfer'],
    ['transfer', 'send', 'transfer'],
    ['transfer', 'split', 'other'],
    ['transfer', 'merger', 'other'],
    ['transfer', 'spin off', 'other'],
    ['transfer', 'exercise', 'other'],
    ['cancel', 'buy', 'other'],
    ['cash', 'pending credit', 'other'],
    ['cash', 'return of principal', 'other'],
    [null, null, 'other'],
    ['unheard-of', 'whatever', 'other'],
  ])('%s / %s -> %s', (type, subtype, expected) => {
    expect(mapTradeType(type, subtype)).toBe(expected)
  })
})

describe('plaidNumberToDecimal8 and mapHoldings', () => {
  it('formats exactly 8 decimals and never -0', () => {
    expect(plaidNumberToDecimal8(10.5)).toBe('10.50000000')
    expect(plaidNumberToDecimal8(0.12345678)).toBe('0.12345678')
    expect(plaidNumberToDecimal8(-2)).toBe('-2.00000000')
    expect(plaidNumberToDecimal8(-1e-12)).toBe('0.00000000')
    expect(() => plaidNumberToDecimal8(Number.NaN)).toThrow()
  })

  it('falls back to ID: symbols and keeps them unique', () => {
    const sec = (id: string, ticker: string | null) =>
      ({
        security_id: id,
        ticker_symbol: ticker,
        name: null,
        type: null,
      }) as never
    const hold = (id: string, q: number | null) =>
      ({
        account_id: 'acct',
        security_id: id,
        quantity: q,
        cost_basis: null,
        institution_price: null,
        institution_value: null,
      }) as never
    const out = mapHoldings(
      [hold('s2', 1), hold('s1', 2), hold('s3', 3), hold('s4', null)],
      [sec('s1', 'ABC'), sec('s2', 'ABC'), sec('s3', null), sec('s4', 'ZZZ')],
    )
    // Sorted by security_id: s1 keeps the ticker, s2 collides and falls back.
    expect(out.map((h) => h.symbol)).toEqual(['ABC', 'ID:s2', 'ID:s3'])
    expect(out[0]).toMatchObject({
      costBasis: null,
      price: null,
      marketValue: null,
    })
  })
})

describe('mapHoldingsDetailed', () => {
  const hold = (account: string, id: string, q: number | null) =>
    ({
      account_id: account,
      security_id: id,
      quantity: q,
      cost_basis: null,
      institution_price: null,
      institution_value: null,
    }) as never
  const sec = (id: string) =>
    ({
      security_id: id,
      ticker_symbol: id.toUpperCase(),
      name: null,
      type: null,
    }) as never

  it('counts holdings with no quantity per account, and maps the rest as mapHoldings does', () => {
    const holdings = [
      hold('a1', 's1', 1),
      hold('a1', 's2', null),
      hold('a1', 's3', undefined as never),
      hold('a2', 's1', null),
      hold('a2', 's2', 4),
    ]
    const securities = [sec('s1'), sec('s2'), sec('s3')]
    const detailed = mapHoldingsDetailed(holdings, securities)
    expect(detailed.mapped).toEqual(mapHoldings(holdings, securities))
    expect(detailed.mapped).toHaveLength(2)
    expect(Object.fromEntries(detailed.noQuantity)).toEqual({ a1: 2, a2: 1 })
  })

  it('has nothing to count when every holding has a quantity', () => {
    const out = mapHoldingsDetailed([hold('a', 's1', 0)], [sec('s1')])
    // Zero is a quantity: it is kept.
    expect(out.mapped).toHaveLength(1)
    expect(out.noQuantity.size).toBe(0)
  })
})

describe('priceDatetime', () => {
  it('keeps a real time as an instant', () => {
    expect(priceDatetime('2026-06-15T14:32:05Z', 1)?.toISOString()).toBe(
      '2026-06-15T14:32:05.000Z',
    )
    expect(priceDatetime('2026-06-15T10:32:05-04:00', 1)?.toISOString()).toBe(
      '2026-06-15T14:32:05.000Z',
    )
    expect(priceDatetime('2026-06-15T14:32:05.250Z', 1)?.toISOString()).toBe(
      '2026-06-15T14:32:05.250Z',
    )
  })

  it('treats a placeholder midnight as no time', () => {
    expect(priceDatetime('2026-06-15T00:00:00Z', 1)).toBeNull()
    expect(priceDatetime('2026-06-15T00:00:00.000Z', 1)).toBeNull()
    expect(priceDatetime('2026-06-15T00:00:00+00:00', 1)).toBeNull()
  })

  it('is null when missing, unparseable, date-only, or there is no price', () => {
    expect(priceDatetime(undefined, 1)).toBeNull()
    expect(priceDatetime(null, 1)).toBeNull()
    expect(priceDatetime('2026-06-15', 1)).toBeNull()
    expect(priceDatetime('not a time', 1)).toBeNull()
    expect(priceDatetime('2026-13-45T10:00:00Z', 1)).toBeNull()
    expect(priceDatetime('2026-06-15T14:32:05Z', null)).toBeNull()
  })

  it('is carried by mapHoldings', () => {
    const [h] = mapHoldings(
      [
        {
          account_id: 'acct',
          security_id: 's1',
          quantity: 1,
          cost_basis: null,
          institution_price: 2,
          institution_value: 2,
          institution_price_datetime: '2026-06-15T14:32:05Z',
        } as never,
      ],
      [
        {
          security_id: 's1',
          ticker_symbol: 'FAKEC',
          name: null,
          type: null,
        } as never,
      ],
    )
    expect(h?.priceDatetime?.toISOString()).toBe('2026-06-15T14:32:05.000Z')
  })
})
