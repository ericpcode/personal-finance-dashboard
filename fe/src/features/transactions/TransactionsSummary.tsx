import type { ReactNode } from 'react'
import type { TransactionFilters } from '@/api/types.ts'
import type { TransactionSummary } from '@/api/schemas.ts'
import { useTransactionSummary } from '@/api/queries.ts'
import { Button } from '@/components/ui/button.tsx'
import { Skeleton } from '@/components/ui/skeleton.tsx'
import { ErrorDetail } from '@/features/overview/ErrorDetail.tsx'
import { errorMessage } from '@/features/overview/errorMessage.ts'
import { formatMoney } from '@/lib/money.ts'
import { exclusionText, labels, netText } from './summaryText.ts'

function Figure({
  label,
  children,
  headline,
}: {
  label: string
  children: ReactNode
  headline?: boolean
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={`money h-7 ${headline ? 'text-lg font-semibold' : 'text-sm leading-7'}`}
      >
        {children}
      </dd>
    </div>
  )
}

/** The four figures; with no data, placeholder bars of the same size (no digits). */
function Figures({ data }: { data?: TransactionSummary }) {
  const l = labels(data?.basis)
  const value = (text: string | undefined) =>
    text ?? <Skeleton className="mt-1 h-5 w-24" />
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
      <Figure label="Net" headline>
        {value(data && netText(data.net))}
      </Figure>
      <Figure label={l.in}>{value(data && formatMoney(data.money_in))}</Figure>
      <Figure label={l.out}>
        {value(data && formatMoney(data.money_out))}
      </Figure>
      <Figure label="Transactions">
        {value(data && `${data.count} counted`)}
      </Figure>
    </dl>
  )
}

/** One sentence for screen readers, set only once the totals have arrived. */
function announcement(s: TransactionSummary): string {
  const l = labels(s.basis)
  const scope =
    s.basis === 'transfer'
      ? 'Transfers between your own accounts, not income or spending'
      : 'Filtered totals'
  return `${scope}: net ${netText(s.net)}, ${l.in} ${formatMoney(s.money_in)}, ${l.out} ${formatMoney(s.money_out)}, ${s.count} counted. ${exclusionText(s)}`
}

/**
 * Totals for every transaction the filters match, above the table. The box
 * keeps one size while loading, so nothing shifts, and a filter change shows
 * placeholders until the new totals arrive (never the previous filter's).
 */
export function TransactionsSummary({
  filters,
}: {
  filters: TransactionFilters
}) {
  const query = useTransactionSummary(filters)
  const data = query.data

  let note: ReactNode
  if (data) {
    note = (
      <>
        {data.basis === 'transfer' && (
          <span className="block">
            Transfers: moves between your own accounts, not income or spending.
          </span>
        )}
        {exclusionText(data)}
      </>
    )
  } else if (query.isPending) {
    note = <Skeleton className="h-4 w-56" />
  }

  return (
    <section
      aria-labelledby="transactions-summary-title"
      className="min-h-32 rounded-md border bg-card p-3 sm:min-h-24"
      data-testid="transactions-summary"
    >
      <h2 id="transactions-summary-title" className="sr-only">
        Totals for the filtered transactions
      </h2>
      {/* Polite: changes are announced once the totals are in, never while loading. */}
      <p aria-live="polite" aria-atomic="true" className="sr-only">
        {data ? announcement(data) : ''}
      </p>
      {query.isError ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm">
            {errorMessage(query.error, 'Filtered totals')}
          </p>
          <ErrorDetail error={query.error} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : (
        <div
          aria-hidden={data ? undefined : 'true'}
          aria-busy={data ? undefined : 'true'}
        >
          <Figures data={data} />
          <p className="mt-2 text-xs text-muted-foreground">{note}</p>
        </div>
      )}
      {!data && !query.isError && (
        <p role="status" className="sr-only">
          Loading totals
        </p>
      )}
    </section>
  )
}
