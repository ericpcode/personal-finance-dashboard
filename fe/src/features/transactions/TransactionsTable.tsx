import { ArrowDown, ArrowUp } from 'lucide-react'
import type { ReactNode } from 'react'
import type { TransactionSort, TransactionsPage } from '@/api/schemas.ts'
import { Skeleton } from '@/components/ui/skeleton.tsx'
import { cn } from '@/lib/utils.ts'
import { amountSortLabel, dateSortLabel, nextAmountSort } from './filters.ts'
import { TransactionRow } from './TransactionRow.tsx'

type Transaction = TransactionsPage['items'][number]

/** Read out with the table, so the order is never told by layout alone. */
const CAPTION: Record<TransactionSort, string> = {
  newest: 'Transactions, newest first',
  amount_desc: 'Transactions, largest amount first (money in or out)',
  amount_asc: 'Transactions, smallest amount first (money in or out)',
}

const HEAD =
  'px-3 py-2 text-left text-xs font-medium tracking-wide text-muted-foreground uppercase md:sticky md:top-0 md:z-10 md:bg-background md:shadow-[inset_0_-1px_0_var(--border)]'

/**
 * A header that sorts on click (md and up). The arrow sits in a slot that is
 * always there, so turning it on moves nothing. The active column shows an
 * arrow and full-strength text, and its name says the order, so colour is
 * never the only sign. Below md the header row is visually hidden, so the
 * button is not rendered there (an invisible control would take keyboard
 * focus); the plain word stays for screen readers, and the Sort select in
 * the filters does the sorting.
 */
function SortHeader({
  children,
  label,
  arrow,
  align,
  onClick,
}: {
  children: ReactNode
  label: string
  /** The active order's arrow, or null when this column is not the sort. */
  arrow: 'down' | 'up' | null
  align: 'left' | 'right'
  onClick: () => void
}) {
  const Icon = arrow === 'up' ? ArrowUp : ArrowDown
  const slot = (
    <Icon
      aria-hidden="true"
      data-arrow={arrow ?? 'none'}
      className={cn('size-3.5 shrink-0', !arrow && 'invisible')}
    />
  )
  return (
    <>
      <span className="md:hidden">{children}</span>
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={onClick}
        className={cn(
          'hidden items-center gap-1 rounded-sm tracking-wide uppercase outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 md:inline-flex',
          arrow && 'text-foreground',
        )}
      >
        {/* Right-aligned text stays put: its arrow goes on the left. */}
        {align === 'right' && slot}
        {children}
        {align === 'left' && slot}
      </button>
    </>
  )
}

/** Bars only, inside the kept table, while a new order loads. */
function SkeletonRows() {
  return Array.from({ length: 8 }, (_, i) => (
    <tr
      key={i}
      aria-hidden="true"
      data-skeleton-row
      className="block border-b md:table-row"
    >
      <td colSpan={5} className="block py-3 md:table-cell">
        <div className="flex items-center gap-4 px-3">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-16" />
        </div>
      </td>
    </tr>
  ))
}

/**
 * A real table with column headers. On phones the header row is visually
 * hidden (the rows are stacked cards) but stays in the page for assistive tech.
 * From md up the Date and Amount headers are sort buttons: Amount cycles
 * newest, largest, smallest; Date goes back to newest.
 */
export function TransactionsTable({
  transactions,
  busy,
  loading = false,
  sort,
  onSortChange,
}: {
  transactions: Transaction[]
  /** New rows are on the way: keep these visible but dimmed. */
  busy: boolean
  /**
   * The first page in a new order is loading: keep the headers (and the
   * focused button) but show bars instead of rows.
   */
  loading?: boolean
  /** The order the rows are in. */
  sort: TransactionSort
  onSortChange: (sort: TransactionSort) => void
}) {
  const amountArrow =
    sort === 'amount_desc' ? 'down' : sort === 'amount_asc' ? 'up' : null
  return (
    <table
      role="table"
      aria-busy={busy || loading}
      className={cn(
        'w-full border-collapse text-sm transition-opacity',
        busy && 'opacity-60',
      )}
    >
      <caption className="sr-only">{CAPTION[sort]}</caption>
      <thead
        role="rowgroup"
        className="sr-only md:not-sr-only md:table-header-group"
      >
        <tr role="row">
          <th
            scope="col"
            role="columnheader"
            aria-sort={sort === 'newest' ? 'descending' : undefined}
            className={HEAD}
          >
            <SortHeader
              label={dateSortLabel(sort)}
              arrow={sort === 'newest' ? 'down' : null}
              align="left"
              onClick={() => onSortChange('newest')}
            >
              Date
            </SortHeader>
          </th>
          <th scope="col" role="columnheader" className={HEAD}>
            Description
          </th>
          <th scope="col" role="columnheader" className={HEAD}>
            Account
          </th>
          <th scope="col" role="columnheader" className={HEAD}>
            Category
          </th>
          <th
            scope="col"
            role="columnheader"
            aria-sort={
              sort === 'amount_desc'
                ? 'descending'
                : sort === 'amount_asc'
                  ? 'ascending'
                  : undefined
            }
            className={cn(HEAD, 'text-right')}
          >
            <SortHeader
              label={amountSortLabel(sort)}
              arrow={amountArrow}
              align="right"
              onClick={() => onSortChange(nextAmountSort(sort))}
            >
              Amount
            </SortHeader>
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup" className="block md:table-row-group">
        {loading ? (
          <SkeletonRows />
        ) : (
          transactions.map((transaction) => (
            <TransactionRow key={transaction.id} transaction={transaction} />
          ))
        )}
      </tbody>
    </table>
  )
}
