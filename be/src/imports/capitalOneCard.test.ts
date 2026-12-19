import { describe, expect, it } from 'vitest'
import { parsePlaidCategory } from '../finance/plaidCategory.js'
import {
  CAPITAL_ONE_CATEGORIES,
  CAPITAL_ONE_HEADER,
  capitalOneCard,
  mapCapitalOneCategory,
  parseCsvDate,
} from './capitalOneCard.js'
import { dedupeKey } from './dedupe.js'

// Fields: transaction date, posted date, card no., description, category, debit, credit.
const row = (over: Partial<Record<number, string>> = {}) => {
  const base = [
    '2026-03-01',
    '2026-03-02',
    '7788',
    'ACME COFFEE',
    'Dining',
    '4.50',
    '',
  ]
  return base.map((v, i) => over[i] ?? v)
}
const parse = (fields: string[]) => capitalOneCard.parseRow(fields)

describe('the format', () => {
  it('has the exact header and a fixed batch name', () => {
    expect(CAPITAL_ONE_HEADER.join(',')).toBe(
      'Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit',
    )
    expect(capitalOneCard.name).toBe('capitalone-card')
  })
})

describe('parseCsvDate', () => {
  it('reads YYYY-MM-DD and MM/DD/YYYY', () => {
    expect(parseCsvDate('2026-03-02')).toBe('2026-03-02')
    expect(parseCsvDate('03/02/2026')).toBe('2026-03-02')
    expect(parseCsvDate(' 12/31/2026 ')).toBe('2026-12-31')
  })
  it('is strict about real calendar dates and the exact shapes', () => {
    for (const bad of [
      '2026-02-30',
      '2026-13-01',
      '2026-00-10',
      '02/30/2026',
      '13/01/2026',
      '3/2/2026',
      '2026-3-2',
      '03-02-2026',
      '2026/03/02',
      '03/02/26',
      '20260302',
      '',
      'tomorrow',
    ]) {
      expect(parseCsvDate(bad), bad).toBeNull()
    }
    expect(parseCsvDate('2028-02-29')).toBe('2028-02-29') // leap day
    expect(parseCsvDate('2027-02-29')).toBeNull()
  })
})

describe('parseRow: amounts', () => {
  it('a debit is money out (negative)', () => {
    expect(parse(row())).toMatchObject({
      ok: true,
      row: { amount: '-4.50', cents: -450, date: '2026-03-02' },
    })
  })

  it('a credit is money in (positive)', () => {
    expect(parse(row({ 5: '', 6: '12.5' }))).toMatchObject({
      ok: true,
      row: { amount: '12.50', cents: 1250 },
    })
  })

  it('converts exact cents, never through a float', () => {
    for (const [text, amount] of [
      ['0.10', '-0.10'],
      ['0.30', '-0.30'],
      ['1', '-1.00'],
      ['1234.5', '-1234.50'],
      ['999999999999.99', '-999999999999.99'],
    ] as const) {
      expect(parse(row({ 5: text })), text).toMatchObject({
        ok: true,
        row: { amount },
      })
    }
  })

  it('accepts a zero amount as 0.00', () => {
    expect(parse(row({ 5: '0.00' }))).toMatchObject({
      ok: true,
      row: { amount: '0.00', cents: 0 },
    })
    expect(parse(row({ 5: '', 6: '0' }))).toMatchObject({
      ok: true,
      row: { amount: '0.00' },
    })
  })

  it('refuses both columns filled, and neither filled', () => {
    expect(parse(row({ 5: '4.50', 6: '4.50' }))).toEqual({
      ok: false,
      reason: 'amount',
    })
    expect(parse(row({ 5: '', 6: '' }))).toEqual({
      ok: false,
      reason: 'amount',
    })
    expect(parse(row({ 5: '  ', 6: '' }))).toEqual({
      ok: false,
      reason: 'amount',
    })
  })

  it.each([
    '-4.50',
    '+4.50',
    '$4.50',
    '1,234.50',
    '4.505',
    '4.',
    '.5',
    '1e3',
    'abc',
    '4 50',
    '1000000000000.00', // more than numeric(14,2) holds
    '99999999999999999999',
  ])('refuses the amount %j', (text) => {
    expect(parse(row({ 5: text }))).toEqual({ ok: false, reason: 'amount' })
    expect(parse(row({ 5: '', 6: text }))).toEqual({
      ok: false,
      reason: 'amount',
    })
  })
})

describe('parseRow: the other fields', () => {
  it('uses the posted date, not the transaction date', () => {
    expect(parse(row({ 0: '2026-03-01', 1: '2026-03-05' }))).toMatchObject({
      row: { date: '2026-03-05' },
    })
  })

  it('accepts either date format in either date column', () => {
    expect(parse(row({ 0: '03/01/2026', 1: '03/02/2026' }))).toMatchObject({
      ok: true,
      row: { date: '2026-03-02' },
    })
  })

  it('refuses a bad date in either column', () => {
    expect(parse(row({ 1: '2026-02-30' }))).toEqual({
      ok: false,
      reason: 'date',
    })
    expect(parse(row({ 0: 'x' }))).toEqual({ ok: false, reason: 'date' })
    expect(parse(row({ 1: '' }))).toEqual({ ok: false, reason: 'date' })
  })

  it('reads the last four of the card number', () => {
    expect(parse(row({ 2: '7788' }))).toMatchObject({
      row: { cardLast4: '7788' },
    })
    expect(parse(row({ 2: '5555667788' }))).toMatchObject({
      row: { cardLast4: '7788' },
    })
    for (const bad of ['', '778', '77x8', '****7788', '7 788']) {
      expect(parse(row({ 2: bad })), bad).toEqual({ ok: false, reason: 'card' })
    }
  })

  it('refuses an empty description, and trims a real one', () => {
    expect(parse(row({ 3: '   ' }))).toEqual({
      ok: false,
      reason: 'description',
    })
    expect(parse(row({ 3: '  ACME  COFFEE ' }))).toMatchObject({
      row: { description: 'ACME  COFFEE' },
    })
  })

  it('takes the bank category only through the fixed map', () => {
    expect(parse(row({ 4: 'Dining' }))).toMatchObject({
      row: { plaidCategory: 'FOOD_AND_DRINK > FOOD_AND_DRINK_RESTAURANT' },
    })
    const unknown = parse(row({ 4: 'Anything else at all' }))
    expect(unknown).toMatchObject({ ok: true, row: { plaidCategory: null } })
    expect(JSON.stringify(unknown)).not.toContain('Anything')
  })

  it('refuses a row with the wrong number of columns', () => {
    expect(parse(row().slice(0, 6))).toEqual({ ok: false, reason: 'columns' })
    expect(parse([...row(), 'extra'])).toEqual({ ok: false, reason: 'columns' })
    expect(parse([])).toEqual({ ok: false, reason: 'columns' })
  })

  it('the reason never holds file content', () => {
    const result = parse(row({ 3: 'SECRET MERCHANT', 5: 'SECRET AMOUNT' }))
    expect(JSON.stringify(result)).not.toContain('SECRET')
  })
})

describe('the category map', () => {
  const EXPECTED: Record<string, string> = {
    Dining: 'FOOD_AND_DRINK > FOOD_AND_DRINK_RESTAURANT',
    Merchandise:
      'GENERAL_MERCHANDISE > GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE',
    'Gas/Automotive': 'TRANSPORTATION > TRANSPORTATION_GAS',
    Airfare: 'TRAVEL > TRAVEL_FLIGHTS',
    'Other Travel': 'TRAVEL > TRAVEL_OTHER_TRAVEL',
    'Car Rental': 'TRAVEL > TRAVEL_RENTAL_CARS',
    'Health Care': 'MEDICAL > MEDICAL_OTHER_MEDICAL',
    Internet: 'RENT_AND_UTILITIES > RENT_AND_UTILITIES_INTERNET_AND_CABLE',
    Entertainment: 'ENTERTAINMENT > ENTERTAINMENT_OTHER_ENTERTAINMENT',
    'Fee/Interest Charge': 'BANK_FEES > BANK_FEES_INTEREST_CHARGE',
    'Other Services':
      'GENERAL_SERVICES > GENERAL_SERVICES_OTHER_GENERAL_SERVICES',
  }

  it.each(Object.entries(EXPECTED))('maps %s', (name, code) => {
    expect(mapCapitalOneCategory(name)).toBe(code)
    expect(mapCapitalOneCategory(`  ${name} `)).toBe(code) // trimmed
    expect(parse(row({ 4: name }))).toMatchObject({
      row: { plaidCategory: code },
    })
  })

  it('has exactly these names', () => {
    expect(CAPITAL_ONE_CATEGORIES).toEqual(EXPECTED)
  })

  it('Payment/Credit, unknown names and an empty column map to null', () => {
    for (const name of [
      'Payment/Credit',
      'payment/credit',
      'dining', // exact names only
      'Unknown',
      '',
      '   ',
      'constructor',
      'toString',
      '__proto__',
    ]) {
      expect(mapCapitalOneCategory(name), name).toBeNull()
    }
    expect(parse(row({ 4: 'Payment/Credit' }))).toMatchObject({
      ok: true,
      row: { plaidCategory: null },
    })
  })

  it('every code is "PRIMARY > DETAILED" with the detailed code under that primary', () => {
    for (const code of Object.values(CAPITAL_ONE_CATEGORIES)) {
      const [primary, detailed] = code.split(' > ')
      expect(primary).toMatch(/^[A-Z_]+$/)
      expect(detailed!.startsWith(`${primary}_`), code).toBe(true)
    }
  })

  it('no code is a transfer, loan payment or income code', () => {
    for (const code of Object.values(CAPITAL_ONE_CATEGORIES)) {
      expect(code).not.toMatch(/TRANSFER_|LOAN_PAYMENTS|INCOME/)
      const primary = parsePlaidCategory(code)?.primary
      expect([
        'TRANSFER_IN',
        'TRANSFER_OUT',
        'LOAN_PAYMENTS',
        'INCOME',
      ]).not.toContain(primary)
    }
  })

  it('does not change the description or amount, and the key ignores it', () => {
    const a = parse(row({ 4: 'Dining' }))
    const b = parse(row({ 4: 'Airfare' }))
    if (!a.ok || !b.ok) throw new Error('rows should parse')
    expect({ ...a.row, plaidCategory: null }).toEqual({
      ...b.row,
      plaidCategory: null,
    })
    const id = '00000000-0000-4000-8000-000000000001'
    expect(dedupeKey(id, a.row.date, a.row.cents, a.row.description, 0)).toBe(
      dedupeKey(id, b.row.date, b.row.cents, b.row.description, 0),
    )
  })
})
