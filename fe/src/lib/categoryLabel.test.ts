import { describe, expect, it } from 'vitest'
import { categoryLabel } from './categoryLabel.ts'

describe('categoryLabel: Plaid codes', () => {
  it.each([
    ['PERSONAL_CARE_HAIR_AND_BEAUTY', 'Personal care · Hair and beauty'],
    ['TRANSFER_IN_OTHER_TRANSFER_IN', 'Transfer in · Other'],
    ['TRANSFER_OUT_TRANSFER_OUT_FROM_APPS', 'Transfer out · From apps'],
    ['TRANSFER_OUT_OTHER_TRANSFER_OUT', 'Transfer out · Other'],
    ['TRANSFER_OUT_ACCOUNT_TRANSFER', 'Transfer out · Account transfer'],
    ['FOOD_AND_DRINK_RESTAURANT', 'Food and drink · Restaurant'],
    ['FOOD_AND_DRINK_FAST_FOOD', 'Food and drink · Fast food'],
    [
      'GENERAL_MERCHANDISE_ONLINE_MARKETPLACES',
      'General merchandise · Online marketplaces',
    ],
    ['GENERAL_SERVICES_AUTOMOTIVE', 'General services · Automotive'],
    [
      'GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT',
      'Government and non profit · Tax payment',
    ],
    [
      'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY',
      'Rent and utilities · Gas and electricity',
    ],
    [
      'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
      'Loan payments · Credit card payment',
    ],
    ['BANK_FEES_ATM_FEES', 'Bank fees · Atm fees'],
    ['HOME_IMPROVEMENT_HARDWARE', 'Home improvement · Hardware'],
    ['TRANSPORTATION_GAS', 'Transportation · Gas'],
    ['TRAVEL_FLIGHTS', 'Travel · Flights'],
    ['MEDICAL_PRIMARY_CARE', 'Medical · Primary care'],
    ['ENTERTAINMENT_MUSIC_AND_AUDIO', 'Entertainment · Music and audio'],
    ['INCOME_WAGES', 'Income · Wages'],
  ])('%s -> %s', (code, label) => {
    expect(categoryLabel(code)).toBe(label)
  })

  it('shows a bare primary category on its own', () => {
    expect(categoryLabel('PERSONAL_CARE')).toBe('Personal care')
    expect(categoryLabel('INCOME')).toBe('Income')
    expect(categoryLabel('TRANSFER_IN')).toBe('Transfer in')
    expect(categoryLabel('FOOD_AND_DRINK')).toBe('Food and drink')
  })

  it('uses the longest primary, so TRANSFER_IN is not read as a detail', () => {
    expect(categoryLabel('TRANSFER_IN_DEPOSIT')).toBe('Transfer in · Deposit')
    expect(categoryLabel('GENERAL_MERCHANDISE_GIFTS')).toBe(
      'General merchandise · Gifts',
    )
  })

  it('does not split on a prefix that is not a whole word', () => {
    // TRAVELLING_X starts with the letters of TRAVEL but is not that primary.
    expect(categoryLabel('TRAVELLING_EXAMPLE')).toBe('Travelling Example')
    expect(categoryLabel('INCOMES_OTHER')).toBe('Incomes Other')
  })
})

describe('categoryLabel: the primary repeated in the detail', () => {
  const PRIMARIES = [
    'INCOME',
    'TRANSFER_IN',
    'TRANSFER_OUT',
    'LOAN_PAYMENTS',
    'BANK_FEES',
    'ENTERTAINMENT',
    'FOOD_AND_DRINK',
    'GENERAL_MERCHANDISE',
    'HOME_IMPROVEMENT',
    'MEDICAL',
    'PERSONAL_CARE',
    'GENERAL_SERVICES',
    'GOVERNMENT_AND_NON_PROFIT',
    'TRANSPORTATION',
    'TRAVEL',
    'RENT_AND_UTILITIES',
  ]
  const sentence = (code: string) => {
    const t = code.toLowerCase().replaceAll('_', ' ')
    return t.charAt(0).toUpperCase() + t.slice(1)
  }

  it('drops the primary phrase from the start of the detail (every primary)', () => {
    for (const p of PRIMARIES) {
      expect(categoryLabel(`${p}_${p}_FROM_APPS`)).toBe(
        `${sentence(p)} · From apps`,
      )
    }
  })

  it('drops the primary phrase from the end of the detail (every primary)', () => {
    for (const p of PRIMARIES) {
      expect(categoryLabel(`${p}_OTHER_${p}`)).toBe(`${sentence(p)} · Other`)
    }
  })

  it('drops it at both ends', () => {
    expect(categoryLabel('TRANSFER_IN_TRANSFER_IN_OTHER_TRANSFER_IN')).toBe(
      'Transfer in · Other',
    )
  })

  it('keeps the full detail when dropping would leave nothing', () => {
    expect(categoryLabel('TRANSFER_IN_TRANSFER_IN')).toBe(
      'Transfer in · Transfer in',
    )
    expect(categoryLabel('TRAVEL_TRAVEL')).toBe('Travel · Travel')
    // Only one echo goes when that is all there is to remove.
    expect(categoryLabel('TRAVEL_TRAVEL_TRAVEL')).toBe('Travel · Travel')
  })

  it('only a whole phrase counts, never part of it', () => {
    expect(categoryLabel('TRANSFER_IN_ACCOUNT_TRANSFER')).toBe(
      'Transfer in · Account transfer',
    )
    expect(categoryLabel('TRANSFER_OUT_TRANSFER_IN_X')).toBe(
      'Transfer out · Transfer in x',
    )
    expect(categoryLabel('FOOD_AND_DRINK_DRINK')).toBe('Food and drink · Drink')
    expect(categoryLabel('FOOD_AND_DRINK_FOOD')).toBe('Food and drink · Food')
  })

  it('does not touch a repeat in the middle of the detail', () => {
    expect(categoryLabel('TRAVEL_A_TRAVEL_B')).toBe('Travel · A travel b')
  })

  it('leaves a detail with no repeat alone', () => {
    expect(categoryLabel('FOOD_AND_DRINK_RESTAURANT')).toBe(
      'Food and drink · Restaurant',
    )
    expect(categoryLabel('PERSONAL_CARE_HAIR_AND_BEAUTY')).toBe(
      'Personal care · Hair and beauty',
    )
  })

  it('is stable on its own output', () => {
    const once = categoryLabel('TRANSFER_OUT_TRANSFER_OUT_FROM_APPS')
    expect(categoryLabel(once)).toBe(once)
  })
})

describe('categoryLabel: fallback and pass-through', () => {
  it('turns an unknown code into Title Case', () => {
    expect(categoryLabel('SOME_UNKNOWN_CODE')).toBe('Some Unknown Code')
    expect(categoryLabel('FAKE_CODE_2')).toBe('Fake Code 2')
    expect(categoryLabel('NEWPRIMARY')).toBe('Newprimary')
  })

  it.each([
    'Dining',
    'Food and Drink',
    'Rent',
    'Groceries',
    'Hair and beauty',
    'Uncategorized',
    'Dr. Visits',
    'Café',
    'ACME Supplies',
  ])('leaves the readable name %j unchanged', (name) => {
    expect(categoryLabel(name)).toBe(name)
  })

  it('handles empty, blank and missing values', () => {
    expect(categoryLabel('')).toBe('')
    expect(categoryLabel('   ')).toBe('')
    expect(categoryLabel(null)).toBe('')
    expect(categoryLabel(undefined)).toBe('')
  })

  it('trims, and copes with stray underscores', () => {
    expect(categoryLabel('  Dining  ')).toBe('Dining')
    expect(categoryLabel(' PERSONAL_CARE_HAIR ')).toBe('Personal care · Hair')
    expect(categoryLabel('PERSONAL_CARE__HAIR')).toBe('Personal care · Hair')
    expect(categoryLabel('PERSONAL_CARE_')).toBe('Personal care')
  })

  it('is stable: a label is already readable, so it passes through again', () => {
    const once = categoryLabel('PERSONAL_CARE_HAIR_AND_BEAUTY')
    expect(categoryLabel(once)).toBe(once)
  })

  it('never throws, whatever the text', () => {
    for (const s of [
      '<b>X</b>',
      '_',
      '__',
      '1',
      'A_',
      '_A',
      '日本語',
      "O'Brien",
      'a\nb',
    ]) {
      expect(() => categoryLabel(s)).not.toThrow()
    }
  })
})
