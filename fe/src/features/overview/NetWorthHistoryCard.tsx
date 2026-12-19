import { useState } from 'react'
import { useNetWorthHistory } from '@/api/queries.ts'
import { ChartDataTable } from '@/components/ChartDataTable.tsx'
import { LazyChart } from '@/components/LazyChart.tsx'
import { useChartPalette } from '@/components/useChartPalette.ts'
import { formatDate, formatMoney } from '@/lib/money.ts'
import { CardEmpty, CardError, CardLoading, CardShell } from './CardStates.tsx'
import { historyOption } from './historyOption.ts'
import { RangeSelector } from './RangeSelector.tsx'
import { DEFAULT_RANGE, type RangeKey } from './ranges.ts'

/** Parked, not deleted: not on the Overview page now. Kept and tested. */
export function NetWorthHistoryCard() {
  const [range, setRange] = useState<RangeKey>(DEFAULT_RANGE)
  const query = useNetWorthHistory(range)
  const palette = useChartPalette()

  let body
  if (query.isPending) {
    body = <CardLoading label="Loading net worth history" height={288} />
  } else if (query.isError) {
    body = (
      <CardError
        what="Net worth history"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    )
  } else {
    const points = query.data.points
    if (points.length < 2) {
      const days = points.length
      const only = points[0]
      body = (
        <div className="space-y-2">
          <CardEmpty>
            {days === 0
              ? 'No history yet. It builds daily once balances are synced.'
              : `History builds daily, ${days} day so far.`}
          </CardEmpty>
          {only && (
            <p className="money text-sm">
              {formatDate(only.date)}: net worth {formatMoney(only.net_worth)}
            </p>
          )}
        </div>
      )
    } else {
      const first = points[0]
      const last = points[points.length - 1]
      const summary =
        `Net worth, cash and investments from ${formatDate(first.date)} to ` +
        `${formatDate(last.date)}. Net worth went from ${formatMoney(first.net_worth)} ` +
        `to ${formatMoney(last.net_worth)}.`
      body = (
        <div aria-busy={query.isPlaceholderData}>
          <LazyChart
            option={historyOption(points, palette)}
            ariaLabel={summary}
            height={288}
          />
          <ChartDataTable
            caption="Net worth history by day"
            headers={['Date', 'Net worth', 'Cash', 'Investments (total)']}
            rows={points.map((p) => [
              formatDate(p.date),
              formatMoney(p.net_worth),
              formatMoney(p.cash),
              formatMoney(p.investments),
            ])}
          />
        </div>
      )
    }
  }

  return (
    <CardShell
      id="history-title"
      title="Net worth history"
      description="Investments are the total of liquid, retirement and other investments."
    >
      <div className="mb-4">
        <RangeSelector value={range} onChange={setRange} />
      </div>
      {body}
    </CardShell>
  )
}
