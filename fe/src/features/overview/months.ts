import type { MonthlySummary } from '@/api/schemas.ts'
import { isNegativeMoney, isPositiveMoney } from '@/lib/money.ts'

type Months = MonthlySummary['months']

/** True if the month has any income or spending. */
export const hasMonthActivity = (m: Months[number]) =>
  [m.income, m.expenses].some((v) => isPositiveMoney(v) || isNegativeMoney(v))

/** Drop empty months before the first one with activity (data may be newer than a year). */
export function trimLeadingEmptyMonths(months: Months): Months {
  const first = months.findIndex(hasMonthActivity)
  return first === -1 ? [] : months.slice(first)
}
