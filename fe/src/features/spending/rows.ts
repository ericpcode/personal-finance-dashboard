import type { SpendingByCategory } from '@/api/schemas.ts'
import { withNetSpend } from '@/features/overview/topCategories.ts'
import type { CategoryRow } from '@/features/overview/topCategories.ts'

type ApiRow = SpendingByCategory['categories'][number]

/** A ranked row, with what the page needs to link or drill in. */
export type SpendingRow = CategoryRow & {
  /** The category id; null for Uncategorized. */
  id: string | null
  /** True when the row is a parent's own spending (no subcategory). */
  direct?: boolean
}

const label = (c: ApiRow) => (c.category_id === null ? 'Uncategorized' : c.name)

/**
 * Every category with net spend, in the API's order (biggest first). Unlike the
 * overview there is no top-8 cap and no "Other", so nothing is added up.
 * Uncategorized stays its own labeled row.
 */
export function selectSpendingRows(
  categories: SpendingByCategory['categories'],
): SpendingRow[] {
  return withNetSpend(categories).map((c) => ({
    id: c.category_id,
    name: label(c),
    amount: c.amount,
    transactions: c.transactions,
    kind: c.category_id === null ? 'uncategorized' : 'category',
  }))
}

/** Rows left out because their refunds exceeded their spending. */
export function countNetRefundRows(
  categories: SpendingByCategory['categories'],
): number {
  return categories.length - withNetSpend(categories).length
}

/** Top-level categories that have at least one subcategory with spending. */
export function parentsWithChildren(
  detailed: SpendingByCategory['categories'],
): Set<string> {
  return new Set(
    detailed.flatMap((c) => (c.parent_id !== null ? [c.parent_id] : [])),
  )
}

/**
 * The rows inside one top-level category, from the detailed level: its
 * subcategories, plus the spending recorded directly on it, labeled
 * "<name> (no subcategory)". Only net spend; the API's order is kept.
 */
export function selectChildRows(
  detailed: SpendingByCategory['categories'],
  parentId: string,
  parentName: string,
): SpendingRow[] {
  return withNetSpend(detailed)
    .filter((c) => c.parent_id === parentId || c.category_id === parentId)
    .map((c) => {
      const direct = c.category_id === parentId
      return {
        id: c.category_id,
        name: direct ? `${parentName} (no subcategory)` : label(c),
        amount: c.amount,
        transactions: c.transactions,
        kind: 'category' as const,
        direct,
      }
    })
}
