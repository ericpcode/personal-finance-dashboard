import type { ReactNode } from 'react'
import type { TransactionsPage } from '@/api/schemas.ts'
import { accountLabel } from '@/lib/accountLabel.ts'
import { formatDate, formatMoney, isPositiveMoney } from '@/lib/money.ts'
import { cn } from '@/lib/utils.ts'

type Transaction = TransactionsPage['items'][number]

/** A small text label. Meaning is in the words, never only in a color. */
function Tag({ children }: { children: ReactNode }) {
  return (
    <span className="ml-2 inline-block rounded border px-1.5 py-0.5 align-middle text-xs font-normal">
      {children}
    </span>
  )
}

/**
 * One transaction. A table row on wide screens; on phones the same markup is
 * laid out as a stacked card (date, description, amount, then account and
 * category) with CSS grid, so there is only one copy in the page for screen
 * readers. Explicit roles keep the table semantics when the layout changes.
 *
 * The amount keeps the API's sign: a minus means money out, whatever the color.
 */
export function TransactionRow({
  transaction: t,
}: {
  transaction: Transaction
}) {
  const isTransfer = t.flow_type === 'transfer'
  const isRefund = t.flow_type === 'expense' && isPositiveMoney(t.amount)

  return (
    <tr
      role="row"
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 border-b px-1 py-3',
        'md:table-row md:px-0 md:py-0',
        // Transfers are excluded from spending totals, so they read as quieter.
        isTransfer && 'text-muted-foreground',
      )}
    >
      <td
        role="cell"
        className="col-start-1 row-start-1 text-xs text-muted-foreground md:table-cell md:px-3 md:py-3 md:text-sm md:whitespace-nowrap md:text-inherit"
      >
        {formatDate(t.date)}
      </td>
      <th
        scope="row"
        role="rowheader"
        className="col-start-1 row-start-2 min-w-0 text-left text-sm font-medium [overflow-wrap:anywhere] md:table-cell md:max-w-md md:px-3 md:py-3 md:font-normal"
      >
        {t.description}
        {t.pending && <Tag>Pending</Tag>}
        {isRefund && <Tag>Refund</Tag>}
      </th>
      <td
        role="cell"
        className="col-start-1 row-start-3 text-xs text-muted-foreground md:table-cell md:px-3 md:py-3 md:text-sm md:text-inherit"
      >
        {accountLabel({
          institution: t.account_institution,
          name: t.account_name,
          last4: t.account_last4,
        })}
      </td>
      <td
        role="cell"
        className="col-start-1 row-start-4 text-xs text-muted-foreground md:table-cell md:px-3 md:py-3 md:text-sm md:text-inherit"
      >
        {isTransfer ? (
          <Tag>Transfer</Tag>
        ) : t.category_name ? (
          t.category_name
        ) : (
          <span className="italic">Uncategorized</span>
        )}
      </td>
      <td
        role="cell"
        className="money col-start-2 row-span-2 row-start-1 text-right text-sm font-medium md:table-cell md:px-3 md:py-3 md:whitespace-nowrap"
      >
        {formatMoney(t.amount)}
      </td>
    </tr>
  )
}
