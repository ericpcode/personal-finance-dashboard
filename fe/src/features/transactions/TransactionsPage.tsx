import { useTransactions } from '@/api/queries.ts'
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

  let body = null
  if (!query.data) {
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
        <TransactionsTable transactions={rows} busy={query.isPlaceholderData} />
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
        onChange={setFilters}
        onClear={clearFilters}
        rangeError={!range.ok}
      />
      {summaryFilters && <TransactionsSummary filters={summaryFilters} />}
      {body}
    </section>
  )
}
