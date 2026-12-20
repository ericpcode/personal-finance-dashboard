/**
 * Cash on hand against what is owed on credit cards. Pure, no I/O: integer
 * cents only (moneyToCents / centsToMoneyString), never floats.
 *
 * Only cards that owe something (owed > 0) count. An overpaid card (a credit
 * balance) is left out of the owed total: its credit cannot pay another card.
 * Amounts are current balances, not statement amounts, and nothing here
 * forecasts income: the running `cash_after` is an illustration of paying
 * every card in due-date order from today's cash.
 */
import { centsToMoneyString, moneyToCents } from './money.js'

export interface CardBalance {
  id: string
  name: string
  institution: string
  last4: string | null
  /** Positive when owed (exact cents); zero or negative cards are dropped. */
  owed: string
  next_due_date: string | null
  days_until_due: number | null
}

export interface CardBill extends CardBalance {
  /** Cash left after paying this card and every card before it in the list. */
  cash_after: string
}

export interface CardPaymentPlan {
  /** Sum of `owed` over the cards that owe something. */
  cards_owed_total: string
  /** cash - cards_owed_total. Negative when the cards are more than the cash. */
  cash_after_cards: string
  /**
   * Owing cards, by next due date (earliest first); cards with no due date go
   * last. Ties by name, then id, so the order is stable.
   */
  bills: CardBill[]
}

function compareBills(a: CardBalance, b: CardBalance): number {
  if (a.next_due_date !== b.next_due_date) {
    if (a.next_due_date === null) return 1
    if (b.next_due_date === null) return -1
    return a.next_due_date < b.next_due_date ? -1 : 1
  }
  if (a.name !== b.name) return a.name < b.name ? -1 : 1
  if (a.id !== b.id) return a.id < b.id ? -1 : 1
  return 0
}

export function planCardPayments(
  cash: string,
  cards: readonly CardBalance[],
): CardPaymentPlan {
  const owing = cards.filter((c) => moneyToCents(c.owed) > 0).sort(compareBills)
  let remaining = moneyToCents(cash)
  let owedTotal = 0
  const bills = owing.map((card) => {
    const owed = moneyToCents(card.owed)
    owedTotal += owed
    remaining -= owed
    return { ...card, cash_after: centsToMoneyString(remaining) }
  })
  return {
    cards_owed_total: centsToMoneyString(owedTotal),
    cash_after_cards: centsToMoneyString(remaining),
    bills,
  }
}
