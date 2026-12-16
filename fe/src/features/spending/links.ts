import {
  toSearchParams,
  UNCATEGORIZED,
} from '@/features/transactions/filters.ts'

/**
 * A link to the Transactions page for one category over a date range (the
 * dates the spending data covers, a month or a year), in the
 * Transactions page's own URL format (built by its own serializer so the two
 * cannot drift). "flow=expense" because spending counts expenses only. A null
 * category id means Uncategorized.
 */
export function transactionsLink(
  { from, to }: { from: string; to: string },
  categoryId: string | null,
): string {
  const params = toSearchParams({
    range: 'custom',
    from,
    to,
    category: categoryId ?? UNCATEGORIZED,
    flow: 'expense',
  })
  return `/transactions?${params.toString()}`
}
