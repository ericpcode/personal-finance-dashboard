import type { TransactionsPage } from '@/api/schemas.ts'
import { cn } from '@/lib/utils.ts'
import { TransactionRow } from './TransactionRow.tsx'

type Transaction = TransactionsPage['items'][number]

const HEAD =
  'px-3 py-2 text-left text-xs font-medium tracking-wide text-muted-foreground uppercase md:sticky md:top-0 md:z-10 md:bg-background md:shadow-[inset_0_-1px_0_var(--border)]'

/**
 * A real table with column headers. On phones the header row is visually
 * hidden (the rows are stacked cards) but stays in the page for assistive tech.
 */
export function TransactionsTable({
  transactions,
  busy,
}: {
  transactions: Transaction[]
  /** New rows are on the way: keep these visible but dimmed. */
  busy: boolean
}) {
  return (
    <table
      role="table"
      aria-busy={busy}
      className={cn(
        'w-full border-collapse text-sm transition-opacity',
        busy && 'opacity-60',
      )}
    >
      <caption className="sr-only">Transactions, newest first</caption>
      <thead
        role="rowgroup"
        className="sr-only md:not-sr-only md:table-header-group"
      >
        <tr role="row">
          <th scope="col" role="columnheader" className={HEAD}>
            Date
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
            className={cn(HEAD, 'text-right')}
          >
            Amount
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup" className="block md:table-row-group">
        {transactions.map((transaction) => (
          <TransactionRow key={transaction.id} transaction={transaction} />
        ))}
      </tbody>
    </table>
  )
}
