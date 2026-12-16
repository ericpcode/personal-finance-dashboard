import { ChartDataTable } from '@/components/ChartDataTable.tsx'
import { LazyChart } from '@/components/LazyChart.tsx'
import { useChartPalette } from '@/components/useChartPalette.ts'
import { formatMoney } from '@/lib/money.ts'
import { holdingsHeight, holdingsOption } from './holdingsOption.ts'
import type { TopHoldings } from './topHoldings.ts'

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`

/** The largest positions as bars, a hidden data table, and a note on what is left out. */
export function HoldingsChart({ top }: { top: TopHoldings }) {
  const palette = useChartPalette()
  const { rows } = top
  return (
    <div className="space-y-3">
      <LazyChart
        option={holdingsOption(rows, palette)}
        ariaLabel={`Largest holdings by market value. Biggest is ${rows[0].name}, ${formatMoney(rows[0].marketValue)}.`}
        height={holdingsHeight(rows.length)}
      />
      <ChartDataTable
        caption="Largest holdings by market value"
        headers={['Holding', 'Account', 'Market value']}
        rows={rows.map((r) => [
          r.name,
          r.accountLabel,
          formatMoney(r.marketValue),
        ])}
      />
      <p className="text-xs text-muted-foreground">
        {top.hidden > 0
          ? `Showing the ${rows.length} largest of ${plural(top.priced, 'priced position', 'priced positions')}; ${plural(top.hidden, 'smaller position isn’t', 'smaller positions aren’t')} shown.`
          : `Showing all ${plural(top.priced, 'priced position', 'priced positions')}.`}
        {top.unpriced > 0 &&
          ` ${plural(top.unpriced, 'position has', 'positions have')} no price and can’t be ranked.`}
      </p>
    </div>
  )
}
