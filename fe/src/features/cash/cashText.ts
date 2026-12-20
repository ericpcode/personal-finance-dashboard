import { formatDate } from '@/lib/money.ts'

/** Due within this many days (or today) gets the "soon" style. */
export const DUE_SOON_DAYS = 7

/** "Due today, Jun 15, 2026", "Due Jun 19, 2026 (in 4 days)", or "No due date set". */
export function dueText(bill: {
  next_due_date: string | null
  days_until_due: number | null
}): string {
  if (bill.next_due_date === null || bill.days_until_due === null) {
    return 'No due date set'
  }
  const date = formatDate(bill.next_due_date)
  const days = bill.days_until_due
  if (days === 0) return `Due today, ${date}`
  return `Due ${date} (in ${days} ${days === 1 ? 'day' : 'days'})`
}

const TYPE_LABELS: Record<string, string> = {
  checking: 'Checking',
  savings: 'Savings',
}

/** "checking" becomes "Checking". */
export function accountTypeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type
}
