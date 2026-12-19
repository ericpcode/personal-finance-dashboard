import { describe, expect, it } from 'vitest'
import { AMOUNT_CLASS, amountDisplay } from './amountDisplay.ts'

const d = (amount: string, flow_type = 'expense', pending = false) =>
  amountDisplay({ amount, flow_type, pending })

describe('amountDisplay', () => {
  it('money out keeps its minus and the default color', () => {
    expect(d('-12.50')).toEqual({ text: '-$12.50', tone: 'outflow' })
    expect(AMOUNT_CLASS.outflow).toBe('text-foreground')
  })

  it('money in has an explicit plus and is positive', () => {
    expect(d('2000.00', 'income')).toEqual({
      text: '+$2,000.00',
      tone: 'inflow',
    })
    expect(AMOUNT_CLASS.inflow).toBe('text-positive')
  })

  it('a refund (positive amount on an expense) is money in', () => {
    expect(d('9.00', 'expense')).toEqual({ text: '+$9.00', tone: 'inflow' })
  })

  it('pending is muted, and still carries its sign', () => {
    expect(d('-6.00', 'expense', true)).toEqual({
      text: '-$6.00',
      tone: 'muted',
    })
    expect(d('6.00', 'income', true)).toEqual({ text: '+$6.00', tone: 'muted' })
    expect(AMOUNT_CLASS.muted).toBe('text-muted-foreground')
  })

  it('transfers are muted both ways; a transfer in still shows plus', () => {
    expect(d('500.00', 'transfer')).toEqual({ text: '+$500.00', tone: 'muted' })
    expect(d('-500.00', 'transfer')).toEqual({
      text: '-$500.00',
      tone: 'muted',
    })
  })

  it('zero has no sign and the default color', () => {
    expect(d('0.00')).toEqual({ text: '$0.00', tone: 'outflow' })
    expect(d('-0.00')).toMatchObject({ tone: 'outflow' })
    expect(d('0.00').text).not.toMatch(/[+-]/)
  })

  it('an amount that is not a decimal shows a dash, with no sign', () => {
    expect(d('abc')).toEqual({ text: '—', tone: 'outflow' })
  })

  it('every sign is also in the text, so color is never the only signal', () => {
    for (const [amount, flow] of [
      ['5.00', 'income'],
      ['5.00', 'expense'],
      ['5.00', 'transfer'],
    ] as const) {
      expect(d(amount, flow).text.startsWith('+')).toBe(true)
    }
    expect(d('-5.00').text.startsWith('-')).toBe(true)
  })

  it('uses only theme tokens', () => {
    for (const cls of Object.values(AMOUNT_CLASS)) {
      expect(cls).toMatch(/^text-(positive|foreground|muted-foreground)$/)
    }
  })
})
