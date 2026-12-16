import { describe, expect, it } from 'vitest'
import {
  balanceAmount,
  centsToMoneyString,
  lastFour,
  mapAccountType,
  mapTransaction,
  plaidNumberToCents,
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
    ['investment', null, 'brokerage'],
    ['loan', 'mortgage', 'other'],
    ['other', null, 'other'],
    ['something-new', 'whatever', 'other'],
  ])('%s / %s -> %s', (type, subtype, expected) => {
    expect(mapAccountType(type, subtype)).toBe(expected)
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
