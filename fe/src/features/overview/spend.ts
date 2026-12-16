import { flipSign, formatMoney, isPositiveMoney } from '@/lib/money.ts'

/**
 * Expenses arrive negative ("-1560.00") and read better as positive spend, so
 * they are flipped for display only. If refunds exceeded spending the API
 * amount is positive; that is shown as a negative spend marked "net refund",
 * never as a plain positive "spent" figure.
 */
export function spentView(expenses: string): {
  /** The amount to plot or sort by, as a money string (spend is positive). */
  amount: string
  text: string
  netRefund: boolean
} {
  const amount = flipSign(expenses)
  return {
    amount,
    text: formatMoney(amount),
    netRefund: isPositiveMoney(expenses),
  }
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
