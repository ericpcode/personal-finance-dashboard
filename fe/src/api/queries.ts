import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query'
import type { TransactionFilters } from './types.ts'
import { useApi } from '@/auth/AuthProvider.tsx'
import { RANGES, type RangeKey } from '@/features/overview/ranges.ts'
import { addDays, addMonths, dateInZone, monthInZone } from '@/lib/time.ts'

/** Net worth as of today (the backend decides what "today" means). */
export function useNetWorth() {
  const client = useApi()
  return useQuery({
    queryKey: ['net-worth'],
    queryFn: () => client.getNetWorth(),
  })
}

/** Net worth per day over a range ending today (in APP_TIMEZONE). */
export function useNetWorthHistory(range: RangeKey) {
  const client = useApi()
  const to = dateInZone(new Date())
  const days = RANGES.find((r) => r.key === range)?.days ?? 90
  const from = addDays(to, -days)
  return useQuery({
    queryKey: ['net-worth-history', from, to],
    queryFn: () => client.getNetWorthHistory({ from, to }),
    // Keep showing the previous range while the next one loads.
    placeholderData: keepPreviousData,
  })
}

/** The last 12 months, ending with the current month (in APP_TIMEZONE). */
export function useMonthlySummary() {
  const client = useApi()
  const to = monthInZone(new Date())
  const from = addMonths(to, -11)
  return useQuery({
    queryKey: ['monthly-summary', from, to],
    queryFn: () => client.getMonthlySummary({ from, to }),
  })
}

/** Spending by top-level category for the current month (in APP_TIMEZONE). */
export function useSpendingByCategory() {
  const client = useApi()
  const month = monthInZone(new Date())
  return useQuery({
    queryKey: ['spending-by-category', month],
    queryFn: () => client.getSpendingByCategory({ month, level: 'top' }),
  })
}

/**
 * Spending for one period at one level: a month (YYYY-MM) or a date range
 * (from and to, both YYYY-MM-DD). "top" rolls children up into their top-level
 * category; "detailed" keeps them apart. The previous period stays on screen
 * (dimmed) while the next one loads.
 */
export function useSpendingPeriod(
  period: { month: string } | { from: string; to: string },
  level: 'top' | 'detailed',
) {
  const client = useApi()
  return useQuery({
    queryKey: ['spending-period', period, level],
    queryFn: () => client.getSpendingByCategory({ ...period, level }),
    placeholderData: keepPreviousData,
  })
}

/**
 * Transactions in the chosen order, a page at a time by cursor. The filters
 * and the sort are part of the query key, so changing either starts again
 * from the first page (no stale cursor, and a cursor never crosses sorts).
 * After a filter change the previous rows stay on screen (dimmed) until the
 * new first page arrives; after a sort change they do not, because rows in
 * the old order would look like the new order. Pass null to hold off (for
 * example, an invalid range).
 */
export function useTransactions(filters: TransactionFilters | null) {
  const client = useApi()
  const sort = filters?.sort ?? 'newest'
  return useInfiniteQuery({
    queryKey: ['transactions', filters],
    queryFn: ({ pageParam }) =>
      client.getTransactions({ ...filters, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    placeholderData: (previous, previousQuery) => {
      const before = previousQuery?.queryKey[1] as TransactionFilters | null
      return (before?.sort ?? 'newest') === sort ? previous : undefined
    },
    enabled: filters !== null,
  })
}

/**
 * Totals over every transaction the filters match (not just the loaded
 * pages). Keyed on the filters with no placeholder data, so a filter change
 * shows a loading state and never the previous filter's total. Pass null to
 * hold off (no filters, or an invalid range).
 */
export function useTransactionSummary(filters: TransactionFilters | null) {
  const client = useApi()
  // Paging does not change the totals, so only the filters are in the key.
  const match = {
    from: filters?.from,
    to: filters?.to,
    accountId: filters?.accountId,
    categoryId: filters?.categoryId,
    uncategorized: filters?.uncategorized,
    flowType: filters?.flowType,
  }
  return useQuery({
    queryKey: ['transaction-summary', match],
    queryFn: () => client.getTransactionSummary(match),
    enabled: filters !== null,
  })
}

/** Every account, including closed ones (old transactions may belong to them). */
export function useAccounts() {
  const client = useApi()
  return useQuery({
    queryKey: ['accounts', 'all'],
    queryFn: () => client.getAccounts({ includeInactive: true }),
    staleTime: 5 * 60_000,
  })
}

/** The category tree, for the filter list. */
export function useCategories() {
  const client = useApi()
  return useQuery({
    queryKey: ['categories'],
    queryFn: () => client.getCategories(),
    staleTime: 5 * 60_000,
  })
}

/** Today's cash accounts and card balances owed (the backend decides "today"). */
export function useCash() {
  const client = useApi()
  return useQuery({
    queryKey: ['cash'],
    queryFn: () => client.getCash(),
  })
}

/** Each account's latest holdings. */
export function useHoldings() {
  const client = useApi()
  return useQuery({
    queryKey: ['holdings'],
    queryFn: () => client.getHoldings(),
  })
}
