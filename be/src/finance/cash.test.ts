import { describe, expect, it } from 'vitest'
import { type CardBalance, planCardPayments } from './cash.js'

const card = (
  id: string,
  owed: string,
  next_due_date: string | null,
  name = `Acme Card ${id}`,
): CardBalance => ({
  id,
  name,
  institution: 'Acme Fake Bank',
  last4: null,
  owed,
  next_due_date,
  days_until_due: null,
})

describe('planCardPayments', () => {
  it('orders by due date, undated cards last, with a running remainder in cents', () => {
    const plan = planCardPayments('1000.10', [
      card('c', '0.03', null),
      card('a', '100.01', '2031-04-20'),
      card('b', '0.07', '2031-04-10'),
    ])
    expect(plan.bills.map((b) => [b.id, b.cash_after])).toEqual([
      ['b', '1000.03'],
      ['a', '900.02'],
      ['c', '899.99'],
    ])
    expect(plan.cards_owed_total).toBe('100.11')
    expect(plan.cash_after_cards).toBe('899.99')
  })

  it('is exact where floats are not (0.1 + 0.2)', () => {
    const plan = planCardPayments('0.30', [
      card('a', '0.10', '2031-01-01'),
      card('b', '0.20', '2031-01-02'),
    ])
    expect(plan.cards_owed_total).toBe('0.30')
    expect(plan.cash_after_cards).toBe('0.00')
  })

  it('leaves out zero and overpaid cards from the list and the total', () => {
    const plan = planCardPayments('50.00', [
      card('zero', '0.00', null),
      card('over', '-5.00', null),
      card('owes', '20.00', null),
    ])
    expect(plan.bills.map((b) => b.id)).toEqual(['owes'])
    expect(plan.cards_owed_total).toBe('20.00')
    expect(plan.cash_after_cards).toBe('30.00')
  })

  it('goes negative (never clamped) when cards are more than cash', () => {
    const plan = planCardPayments('10.00', [card('a', '25.50', '2031-01-01')])
    expect(plan.bills[0]?.cash_after).toBe('-15.50')
    expect(plan.cash_after_cards).toBe('-15.50')
  })

  it('breaks ties on the same due date by name, then id', () => {
    const plan = planCardPayments('0.00', [
      card('2', '1.00', '2031-01-01', 'Beta'),
      card('3', '1.00', '2031-01-01', 'Alpha'),
      card('1', '1.00', '2031-01-01', 'Alpha'),
    ])
    expect(plan.bills.map((b) => b.id)).toEqual(['1', '3', '2'])
  })

  it('returns zeros and no bills when nothing is owed', () => {
    expect(planCardPayments('12.34', [])).toEqual({
      cards_owed_total: '0.00',
      cash_after_cards: '12.34',
      bills: [],
    })
  })
})
