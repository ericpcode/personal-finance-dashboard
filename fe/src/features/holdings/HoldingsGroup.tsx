import { ChevronDown, ChevronRight } from 'lucide-react'
import { useId, useState } from 'react'
import { Card } from '@/components/ui/card.tsx'
import { formatMoney } from '@/lib/money.ts'
import { AsOfTime } from './AsOfTime.tsx'
import { freshness, pricesDiffer } from './freshness.ts'
import { PositionsTable } from './PositionsTable.tsx'
import type { HoldingsAccount } from './topHoldings.ts'

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="money font-semibold">{value}</dd>
    </div>
  )
}

/**
 * One account's holdings, collapsible. Open by default; the state lives only
 * in the page (nothing is remembered). The values come from the API as given:
 * the group's holdings value is the API's, never added up here.
 */
export function HoldingsGroup({
  account,
  label,
  balance,
}: {
  account: HoldingsAccount
  label: string
  /** The account's balance from /api/accounts, if known. */
  balance: { amount: string; asOf: string | null } | null
}) {
  const [open, setOpen] = useState(true)
  const base = useId()
  const titleId = `${base}-title`
  const panelId = `${base}-panel`
  const count = account.positions.length
  const asOf = freshness(account)

  return (
    <Card role="region" aria-labelledby={titleId} className="gap-0 py-0">
      <h2 className="text-base font-semibold">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-start gap-3 rounded-xl p-4 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {open ? (
            <ChevronDown
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
          ) : (
            <ChevronRight
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
          )}
          <span className="min-w-0 flex-1">
            <span id={titleId} className="block break-words">
              {label}
            </span>
            <span className="block text-xs font-normal text-muted-foreground">
              {count} {count === 1 ? 'position' : 'positions'}
            </span>
            <span className="block text-xs font-normal text-muted-foreground">
              {asOf.label} <AsOfTime value={asOf.value} />
            </span>
          </span>
        </button>
      </h2>
      <dl className="flex flex-wrap gap-x-8 gap-y-2 px-4 pb-3 pl-11 text-sm">
        <Figure
          label="Holdings value"
          value={formatMoney(account.total_market_value)}
        />
        {balance && (
          <Figure label="Account balance" value={formatMoney(balance.amount)} />
        )}
      </dl>
      <div id={panelId} hidden={!open} className="px-3 pb-3">
        {account.unpriced > 0 && (
          <p className="px-1 pb-2 text-xs text-muted-foreground">
            {account.unpriced}{' '}
            {account.unpriced === 1 ? 'position has' : 'positions have'} no
            price and {account.unpriced === 1 ? 'isn’t' : 'aren’t'} in the
            holdings value.
          </p>
        )}
        {count === 0 ? (
          <p className="px-1 text-sm text-muted-foreground">No positions.</p>
        ) : (
          <PositionsTable
            positions={account.positions}
            showPriceTimes={pricesDiffer(account.positions)}
            caption={`Positions in ${label}`}
          />
        )}
      </div>
    </Card>
  )
}
