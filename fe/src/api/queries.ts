import { useQuery } from '@tanstack/react-query'
import { useApi } from '@/auth/AuthProvider.tsx'

/** Net worth as of today (the backend decides what "today" means). */
export function useNetWorth() {
  const client = useApi()
  return useQuery({
    queryKey: ['net-worth'],
    queryFn: () => client.getNetWorth(),
  })
}
