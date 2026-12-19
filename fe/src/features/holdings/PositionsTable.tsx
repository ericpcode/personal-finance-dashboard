import type { ReactNode } from 'react'
import { formatPrice, formatQuantity } from '@/lib/decimal.ts'
import { formatMoney } from '@/lib/money.ts'
import { cn } from '@/lib/utils.ts'
import { AsOfTime } from './AsOfTime.tsx'
import { securityTypeLabel } from './securityType.ts'
import {
  positionName,
  positionTicker,
  type HoldingsAccount,
} from './topHoldings.ts'

const HEAD =
  'px-3 py-2 text-left text-xs font-medium tracking-wide text-muted-foreground uppercase'

/** A missing value: a dash for the eye, words for a screen reader. */
function Missing({ what }: { what: string }) {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{what}</span>
    </>
  )
}

/** A phone-only label for a value, since the header row is hidden there. */
function Label({ children }: { children: ReactNode }) {
  return (
    <span className="mr-1 text-xs text-muted-foreground md:hidden">
      {children}{' '}
    </span>
  )
}

/**
 * Positions of one account. A real table on wide screens; on phones each row
 * is a stacked card laid out with CSS grid (same markup, one copy for screen
 * readers), so nothing scrolls sideways at 375px.
 */
export function PositionsTable({
  positions,
  caption,
  showPriceTimes = false,
}: {
  positions: HoldingsAccount['positions']
  caption: string
  /** Show each price's own time (when an account's price times differ). */
  showPriceTimes?: boolean
}) {
  return (
    <table role="table" className="w-full border-collapse text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead
        role="rowgroup"
        className="sr-only md:not-sr-only md:table-header-group"
      >
        <tr role="row" className="md:border-b">
          <th scope="col" role="columnheader" className={HEAD}>
            Security
          </th>
          <th scope="col" role="columnheader" className={HEAD}>
            Type
          </th>
          <th
            scope="col"
            role="columnheader"
            className={cn(HEAD, 'text-right')}
          >
            Quantity
          </th>
          <th
            scope="col"
            role="columnheader"
            className={cn(HEAD, 'text-right')}
          >
            Price
          </th>
          <th
            scope="col"
            role="columnheader"
            className={cn(HEAD, 'text-right')}
          >
            Market value
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup" className="block md:table-row-group">
        {positions.map((p, index) => {
          const ticker = positionTicker(p)
          return (
            <tr
              key={`${p.symbol}-${index}`}
              role="row"
              className={cn(
                'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 border-b px-1 py-3',
                'md:table-row md:px-0 md:py-0',
              )}
            >
              <td
                role="cell"
                className="col-start-1 row-start-1 min-w-0 font-medium break-words md:table-cell md:px-3 md:py-2"
              >
                {positionName(p)}
                {ticker && (
                  <>
                    {' '}
                    <span className="text-xs font-normal text-muted-foreground">
                      {ticker}
                    </span>
                  </>
                )}
              </td>
              <td
                role="cell"
                className="col-start-1 row-start-2 text-xs text-muted-foreground md:table-cell md:px-3 md:py-2 md:text-sm md:text-foreground"
              >
                {securityTypeLabel(p.security_type)}
              </td>
              <td
                role="cell"
                className="money col-start-1 row-start-3 md:table-cell md:px-3 md:py-2 md:text-right"
              >
                <Label>Qty</Label>
                <span>{formatQuantity(p.quantity)}</span>
              </td>
              <td
                role="cell"
                className="money col-start-2 row-start-3 text-right md:table-cell md:px-3 md:py-2"
              >
                <Label>Price</Label>
                {p.price === null ? (
                  <Missing what="No price" />
                ) : (
                  <span>{formatPrice(p.price)}</span>
                )}
                {showPriceTimes && p.price !== null && p.price_as_of && (
                  <span className="block text-xs text-muted-foreground">
                    <span className="sr-only">Price as of </span>
                    <AsOfTime value={p.price_as_of} year={false} />
                  </span>
                )}
              </td>
              <td
                role="cell"
                className="money col-start-2 row-start-1 text-right font-semibold md:table-cell md:px-3 md:py-2"
              >
                {p.market_value === null ? (
                  <Missing what="No market value" />
                ) : (
                  <span>{formatMoney(p.market_value)}</span>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
