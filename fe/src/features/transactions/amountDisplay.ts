/**
 * How a transaction amount reads: its text and its tone. Display only.
 *
 * - Money out keeps the API's minus sign, in the default color.
 * - Money in gets an explicit "+" and the positive (green) color, so color is
 *   never the only signal. A refund is a positive amount on an expense, so it
 *   is money in.
 * - Pending and transfer amounts are muted. A transfer in still shows "+".
 *   Transfers are excluded from spending and income totals.
 * - Zero has no sign. An amount that is not a decimal shows as "—".
 */
import { formatMoney, isPositiveMoney } from '@/lib/money.ts'

export type AmountTone = 'inflow' | 'outflow' | 'muted'

export interface AmountDisplay {
  text: string
  tone: AmountTone
}

export function amountDisplay(t: {
  amount: string
  flow_type: string
  pending: boolean
}): AmountDisplay {
  const formatted = formatMoney(t.amount)
  const inflow = isPositiveMoney(t.amount)
  const text = inflow ? `+${formatted}` : formatted
  if (t.flow_type === 'transfer' || t.pending) return { text, tone: 'muted' }
  if (inflow) return { text, tone: 'inflow' }
  return { text, tone: 'outflow' }
}

/** Theme-token classes only (see --positive in index.css). */
export const AMOUNT_CLASS: Record<AmountTone, string> = {
  inflow: 'text-positive',
  outflow: 'text-foreground',
  muted: 'text-muted-foreground',
}
