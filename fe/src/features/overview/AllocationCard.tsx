import { useNetWorth } from '@/api/queries.ts'
import type { NetWorth } from '@/api/schemas.ts'
import { LazyChart } from '@/components/LazyChart.tsx'
import { useChartPalette } from '@/components/useChartPalette.ts'
import { allocate } from '@/lib/allocation.ts'
import { formatMoney, isNegativeMoney } from '@/lib/money.ts'
import {
  allocationInputs,
  allocationOption,
  sliceColor,
} from './allocationOption.ts'
import { CardEmpty, CardError, CardLoading, CardShell } from './CardStates.tsx'

const EMPTY_TEXT = {
  negative:
    'A balance is below zero, so the split cannot be drawn as a chart. The amounts are in the Net worth card above.',
  zero: 'No assets to show yet.',
} as const

function Loaded({ data }: { data: NetWorth }) {
  const palette = useChartPalette()
  const result = allocate(allocationInputs(data))
  if (result.kind === 'empty') {
    return <CardEmpty>{EMPTY_TEXT[result.reason]}</CardEmpty>
  }
  const { slices } = result
  const summary = slices
    .map((s) => `${s.label} ${formatMoney(s.amount)}, ${s.percent}`)
    .join('; ')
  const overpaid = isNegativeMoney(data.credit_card_owed)

  return (
    <div className="grid items-center gap-6 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
      <LazyChart
        option={allocationOption(slices, palette)}
        ariaLabel={`Net worth allocation: ${summary}.`}
        height={224}
      />
      <div>
        <ul aria-label="Allocation by bucket" className="divide-y">
          {slices.map((s) => (
            <li
              key={s.key}
              className="flex items-baseline justify-between gap-4 py-2 text-sm"
            >
              <span className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-block size-3 shrink-0 rounded-sm"
                  style={{ backgroundColor: sliceColor(s.key, palette) }}
                />
                {s.label}
              </span>
              <span className="money text-right">
                {formatMoney(s.amount)}
                <span className="ml-3 inline-block min-w-14 text-muted-foreground">
                  {s.percent}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 flex items-baseline justify-between gap-4 border-t pt-3 text-sm">
          <span>
            {overpaid
              ? 'Credit card balance (overpaid)'
              : 'Credit card balance owed'}
            <span className="block text-xs text-muted-foreground">
              {data.credit_card_as_of === null
                ? 'No credit cards'
                : 'Shown separately, not part of the chart'}
            </span>
          </span>
          <span className="money text-right">
            {formatMoney(data.credit_card_owed)}
          </span>
        </p>
      </div>
    </div>
  )
}

export function AllocationCard() {
  const query = useNetWorth()

  let body
  if (query.isPending) {
    body = <CardLoading label="Loading net worth allocation" height={224} />
  } else if (query.isError) {
    body = (
      <CardError
        what="Net worth allocation"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    )
  } else if (query.data.as_of === null) {
    body = (
      <CardEmpty>No balances yet. They appear after the first sync.</CardEmpty>
    )
  } else {
    body = <Loaded data={query.data} />
  }

  return (
    <CardShell
      id="allocation-title"
      title="Net worth allocation"
      description="Where your assets are held. Debt is not a slice, because a chart cannot show a negative: the credit card balance owed is shown beside it."
    >
      {body}
    </CardShell>
  )
}
