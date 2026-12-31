import { useRef, useState } from 'react'
import { useTransactions } from '@/api/queries.ts'
import type { TransactionSort } from '@/api/types.ts'
import { Button } from '@/components/ui/button.tsx'
import { Skeleton } from '@/components/ui/skeleton.tsx'
import { dateInZone } from '@/lib/time.ts'
import { ErrorDetail } from '@/features/overview/ErrorDetail.tsx'
import { errorMessage } from '@/features/overview/errorMessage.ts'
import {
  hasActiveFilters,
  hasSummaryFilters,
  resolveRange,
  toApiFilters,
  type Filters,
} from './filters.ts'
import { TransactionsFilters } from './TransactionsFilters.tsx'
import { TransactionsSummary } from './TransactionsSummary.tsx'
import { TransactionsTable } from './TransactionsTable.tsx'
import { useTransactionFilters } from './useTransactionFilters.ts'

/** Placeholder rows: bars only, so no digits can flash while loading. */
function TransactionsSkeleton() {
  return (
    <div role="status" aria-label="Loading transactions" aria-busy="true">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="flex items-center gap-4 border-b py-3">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  )
}

export function TransactionsPage() {
  const { filters, setFilters, clearFilters } = useTransactionFilters()
  const bodyRef = useRef<HTMLDivElement>(null)
  // The list's height when the sort last changed (undefined until then): the
  // loading rows keep it, so the page does not jump while the first page in
  // the new order loads.
  const [heldHeight, setHeldHeight] = useState<number>()
  const onFiltersChange = (next: Filters, options?: { replace?: boolean }) => {
    if (next.sort !== filters.sort) {
      setHeldHeight(bodyRef.current?.offsetHeight ?? 0)
    }
    setFilters(next, options)
  }
  const sort = filters.sort ?? 'newest'
  // The header buttons and the phone select write the same URL parameter.
  const onSortChange = (next: TransactionSort) =>
    onFiltersChange({
      ...filters,
      sort: next === 'newest' ? undefined : next,
    })
  const today = dateInZone(new Date())
  const range = resolveRange(filters, today)
  // A backwards custom range is not sent (the API would answer 400).
  const apiFilters = range.ok ? toApiFilters(filters, range) : null
  const query = useTransactions(apiFilters)
  // Totals over the whole filtered set, only when something is filtered.
  const summaryFilters = hasSummaryFilters(filters) ? apiFilters : null
  const filtered = hasActiveFilters(filters)

  const rows = query.data?.pages.flatMap((page) => page.items) ?? []
  const loaded = `${rows.length} ${rows.length === 1 ? 'transaction' : 'transactions'} loaded`

  // After a sort change, the old order is dropped, but the table (and the
  // header button that may have focus) stays, with bars for rows.
  const sortLoading =
    !query.data && !query.isError && range.ok && heldHeight !== undefined

  let body = null
  if (sortLoading) {
    body = (
      <div className="space-y-3">
        <TransactionsTable
          transactions={[]}
          busy={false}
          loading
          sort={sort}
          onSortChange={onSortChange}
        />
        <p role="status" className="text-sm text-muted-foreground">
          Loading transactions…
        </p>
      </div>
    )
  } else if (!query.data) {
    if (query.isError) {
      body = (
        <div role="alert" className="space-y-3">
          <div className="space-y-1">
            <p className="text-sm">
              {errorMessage(query.error, 'Transactions')}
            </p>
            <ErrorDetail error={query.error} />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
          >
            Try again
          </Button>
        </div>
      )
    } else if (range.ok) {
      body = <TransactionsSkeleton />
    }
  } else if (rows.length === 0) {
    body = filtered ? (
      <div className="space-y-3 py-6">
        <p className="text-sm">No transactions match these filters.</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={clearFilters}
        >
          Clear filters
        </Button>
      </div>
    ) : (
      <p className="py-6 text-sm text-muted-foreground">
        No transactions yet. They appear after the first sync.
      </p>
    )
  } else {
    body = (
      <div className="space-y-3">
        <TransactionsTable
          transactions={rows}
          busy={query.isPlaceholderData}
          sort={sort}
          onSortChange={onSortChange}
        />
        <div className="flex flex-wrap items-center gap-3">
          <p role="status" className="text-sm text-muted-foreground">
            {query.isPlaceholderData ? 'Updating…' : loaded}
            {!query.isPlaceholderData && !query.hasNextPage
              ? '. No more transactions.'
              : ''}
          </p>
          {query.isFetchNextPageError ? (
            <div role="alert" className="space-y-1">
              <p className="text-sm">More transactions could not be loaded.</p>
              <ErrorDetail error={query.error} />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void query.fetchNextPage()}
              >
                Try again
              </Button>
            </div>
          ) : (
            query.hasNextPage && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={query.isFetchingNextPage || query.isPlaceholderData}
                onClick={() => void query.fetchNextPage()}
              >
                {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </Button>
            )
          )}
        </div>
      </div>
    )
  }

  return (
    <section aria-labelledby="transactions-title" className="space-y-4">
      <h1 id="transactions-title" className="text-2xl font-semibold">
        Transactions
      </h1>
      <TransactionsFilters
        filters={filters}
        onChange={onFiltersChange}
        onClear={clearFilters}
        rangeError={!range.ok}
      />
      {summaryFilters && <TransactionsSummary filters={summaryFilters} />}
      <div
        ref={bodyRef}
        style={
          sortLoading && heldHeight ? { minHeight: heldHeight } : undefined
        }
      >
        {body}
      </div>
    </section>
  )
}
