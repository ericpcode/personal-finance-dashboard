import type { TransactionSummary } from '@/api/schemas.ts'
import { formatMoney, isNegativeMoney, isPositiveMoney } from '@/lib/money.ts'

/** "+$976.02 net in", "-$12.00 net out", or "$0.00": the sign and words, not color. */
export function netText(net: string): string {
  if (isPositiveMoney(net)) return `+${formatMoney(net)} net in`
  if (isNegativeMoney(net)) return `${formatMoney(net)} net out`
  return formatMoney(net)
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`

/** "Excludes 2 transfers and 1 pending." Only the parts that are not zero. */
export function exclusionText(s: TransactionSummary): string {
  const parts = []
  if (s.excluded_transfers > 0) {
    parts.push(plural(s.excluded_transfers, 'transfer', 'transfers'))
  }
  if (s.excluded_pending > 0) parts.push(`${s.excluded_pending} pending`)
  if (parts.length === 0) {
    return s.basis === 'transfer'
      ? 'No pending transfers left out.'
      : 'No transfers or pending transactions left out.'
  }
  return `Excludes ${parts.join(' and ')}.`
}

/** Figure labels for each basis. */
export function labels(basis: TransactionSummary['basis'] | undefined) {
  return basis === 'transfer'
    ? { in: 'Moved in', out: 'Moved out' }
    : { in: 'Money in (incl. refunds)', out: 'Money out (before refunds)' }
}
