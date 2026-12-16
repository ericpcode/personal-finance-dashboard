import type { SpendingByCategory } from '@/api/schemas.ts'
import { isNegativeMoney, sumMoney } from '@/lib/money.ts'

export const TOP_CATEGORY_LIMIT = 8

/**
 * Only categories with net spend (a negative amount). One whose refunds
 * exceeded its spending has nothing to show. Shared by every page that ranks
 * spending, so they apply the same rule. Order is kept.
 */
export function withNetSpend(
  categories: SpendingByCategory['categories'],
): SpendingByCategory['categories'] {
  return categories.filter((c) => isNegativeMoney(c.amount))
}

export type CategoryRow = {
  name: string
  /** Signed, as the API sends it (spending is negative). */
  amount: string
  transactions: number
  kind: 'category' | 'uncategorized' | 'other'
}

/**
 * The rows for the spending chart: the top categories plus one "Other" row.
 *
 * - Only categories with net spend (a negative amount) count. A category whose
 *   refunds exceeded its spending has nothing to show, and is left out of both
 *   the top rows and "Other".
 * - Order is the API's (biggest spending first); nothing is re-sorted.
 * - Uncategorized is always its own clearly labeled row. If it would fall into
 *   "Other" it takes the last top slot instead, so it is never hidden.
 * - "Other" is the exact sum of the remaining categories (sumMoney), because
 *   the API returns every category but no rest-of-total.
 */
export function selectTopCategories(
  categories: SpendingByCategory['categories'],
  limit: number = TOP_CATEGORY_LIMIT,
): CategoryRow[] {
  const spending = withNetSpend(categories)
  const top = spending.slice(0, limit)
  const uncategorized = spending.find((c) => c.category_id === null)
  if (uncategorized && !top.includes(uncategorized)) {
    top[limit - 1] = uncategorized
  }
  const rest = spending.filter((c) => !top.includes(c))

  const rows: CategoryRow[] = top.map((c) => ({
    name: c.category_id === null ? 'Uncategorized' : c.name,
    amount: c.amount,
    transactions: c.transactions,
    kind: c.category_id === null ? 'uncategorized' : 'category',
  }))
  if (rest.length > 0) {
    rows.push({
      name: `Other (${rest.length} ${rest.length === 1 ? 'category' : 'categories'})`,
      amount: sumMoney(rest.map((c) => c.amount)),
      transactions: rest.reduce((count, c) => count + c.transactions, 0),
      kind: 'other',
    })
  }
  return rows
}
