import type { ReactNode } from 'react'
import type { TransactionsPage } from '@/api/schemas.ts'
import { accountParts } from '@/lib/accountLabel.ts'
import { categoryLabel } from '@/lib/categoryLabel.ts'
import { formatDate, isPositiveMoney } from '@/lib/money.ts'
import { cn } from '@/lib/utils.ts'
import { AMOUNT_CLASS, amountDisplay } from './amountDisplay.ts'

type Transaction = TransactionsPage['items'][number]

type TagTone = 'neutral' | 'positive'

/** A small text label. Meaning is in the words, never only in a color. */
function Tag({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: TagTone
}) {
  return (
    <span
      className={cn(
        'ml-2 inline-block rounded border bg-muted px-1.5 py-0.5 align-middle text-xs font-medium',
        tone === 'positive'
          ? 'border-positive/50 text-positive'
          : 'text-foreground',
      )}
    >
      {children}
    </span>
  )
}

/**
 * One transaction. A table row on wide screens; on phones the same markup is
 * laid out as a stacked card (date, description, account, then category, with
 * the amount beside them) using CSS grid, so there is only one copy in the page for
 * screen readers. Explicit roles keep the table semantics when the layout
 * changes.
 *
 * The amount keeps the API's sign (a minus means money out) and gets a "+"
 * for money in, whatever the color. Display only: nothing here changes data.
 */
export function TransactionRow({
  transaction: t,
}: {
  transaction: Transaction
}) {
  const isTransfer = t.flow_type === 'transfer'
  const isRefund = t.flow_type === 'expense' && isPositiveMoney(t.amount)
  const amount = amountDisplay(t)
  const account = accountParts({
    institution: t.account_institution,
    name: t.account_name,
    last4: t.account_last4,
  })
  const category = categoryLabel(t.category_name)

  return (
    <tr
      role="row"
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 border-b px-1 py-4',
        'md:table-row md:px-0 md:py-0 md:transition-colors md:hover:bg-muted/50',
        // Transfers are excluded from spending totals, so they read as quieter.
        isTransfer && 'text-muted-foreground',
      )}
    >
      <td
        role="cell"
        className="col-start-1 row-start-1 text-xs text-muted-foreground md:table-cell md:px-3 md:py-4 md:text-sm md:whitespace-nowrap"
      >
        {formatDate(t.date)}
      </td>
      <th
        scope="row"
        role="rowheader"
        className={cn(
          'col-start-1 row-start-2 min-w-0 text-left text-sm font-medium [overflow-wrap:anywhere] md:table-cell md:max-w-sm md:px-3 md:py-4',
          isTransfer
            ? 'text-muted-foreground'
            : t.pending
              ? 'text-foreground/80'
              : 'text-foreground',
        )}
      >
        {t.description}
        {t.pending && <Tag>Pending</Tag>}
        {isRefund && <Tag tone="positive">Refund</Tag>}
      </th>
      <td
        role="cell"
        className="col-start-1 row-start-3 text-xs text-muted-foreground md:table-cell md:min-w-56 md:px-3 md:py-4 md:text-sm"
      >
        <span className="block">{account.primary}</span>
        {account.mask && (
          <>
            {' '}
            <span className="block text-xs">{account.mask}</span>
          </>
        )}
      </td>
      <td
        role="cell"
        className="col-start-1 row-start-4 min-w-0 md:table-cell md:min-w-52 md:px-3 md:py-4"
      >
        {isTransfer ? (
          <Tag>Transfer</Tag>
        ) : category ? (
          <span
            title={category}
            className="inline-block max-w-full truncate rounded-md bg-muted px-2 py-0.5 align-middle text-xs whitespace-nowrap text-muted-foreground md:max-w-64"
          >
            {category}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground italic">
            Uncategorized
          </span>
        )}
      </td>
      <td
        role="cell"
        data-tone={amount.tone}
        className={cn(
          'money col-start-2 row-span-2 row-start-1 text-right text-sm font-medium md:table-cell md:px-3 md:py-4 md:whitespace-nowrap',
          AMOUNT_CLASS[amount.tone],
        )}
      >
        {amount.text}
      </td>
    </tr>
  )
}
