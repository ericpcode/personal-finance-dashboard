import { keepPreviousData, useQuery } from '@tanstack/react-query'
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
