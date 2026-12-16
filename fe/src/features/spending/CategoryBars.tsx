import { ChartDataTable } from '@/components/ChartDataTable.tsx'
import { LazyChart } from '@/components/LazyChart.tsx'
import { useChartPalette } from '@/components/useChartPalette.ts'
import {
  categoriesHeight,
  categoriesOption,
} from '@/features/overview/categoriesOption.ts'
import { flipSign, formatMoney } from '@/lib/money.ts'
import type { SpendingRow } from './rows.ts'

/** Ranked horizontal bars (the overview's chart), with a hidden data table. */
export function CategoryBars({
  rows,
  caption,
  ariaLabel,
}: {
  rows: SpendingRow[]
  caption: string
  ariaLabel: string
}) {
  const palette = useChartPalette()
  return (
    <>
      <LazyChart
        option={categoriesOption(rows, palette)}
        ariaLabel={ariaLabel}
        height={categoriesHeight(rows.length)}
      />
      <ChartDataTable
        caption={caption}
        headers={['Category', 'Spent', 'Transactions']}
        rows={rows.map((r) => [
          r.name,
          formatMoney(flipSign(r.amount)),
          String(r.transactions),
        ])}
      />
    </>
  )
}
