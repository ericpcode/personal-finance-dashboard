import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router'
import {
  clearedFilters,
  parseFilters,
  toSearchParams,
  type Filters,
} from './filters.ts'

/**
 * The filters, kept in the URL query string so the Back button and a reload
 * restore them. Changing a filter adds a history entry; typing custom dates
 * replaces it, so Back is not flooded with every keystroke. The sort lives
 * there too; clearing the filters keeps it.
 */
export function useTransactionFilters() {
  const [searchParams, setSearchParams] = useSearchParams()
  const filters = useMemo(() => parseFilters(searchParams), [searchParams])

  const setFilters = useCallback(
    (next: Filters, options: { replace?: boolean } = {}) => {
      setSearchParams(toSearchParams(next), { replace: options.replace })
    },
    [setSearchParams],
  )
  const clearFilters = useCallback(() => {
    setSearchParams(toSearchParams(clearedFilters(filters)))
  }, [filters, setSearchParams])

  return { filters, setFilters, clearFilters }
}
