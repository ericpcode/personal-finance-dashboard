import { describe, expect, it } from 'vitest'
import {
  CAPITAL_ONE_HEADER,
  capitalOneCard,
  parseCsvDate,
} from './capitalOneCard.js'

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

  it('ignores the bank category column', () => {
    const a = parse(row({ 4: 'Dining' }))
    const b = parse(row({ 4: 'Anything else at all' }))
    expect(a).toEqual(b)
    expect(JSON.stringify(a)).not.toContain('Dining')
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
