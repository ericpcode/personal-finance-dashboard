import { categoriesHeight } from '@/features/overview/categoriesOption.ts'
import { escapeHtml } from '@/features/overview/spend.ts'
import { toChartNumber } from '@/lib/chartNumber.ts'
import type { ChartPalette } from '@/lib/chartColors.ts'
import type { EChartsCoreOption } from '@/lib/echarts.ts'
import { formatMoney } from '@/lib/money.ts'
import type { TopRow } from './topHoldings.ts'

export const holdingsHeight = categoriesHeight

/**
 * Horizontal bars of the largest positions, biggest at the top, each with its
 * market value written at the end of the bar (from the original strings).
 * The only number conversion is toChartNumber, for the bar length.
 */
export function holdingsOption(
  rows: TopRow[],
  palette: ChartPalette,
): EChartsCoreOption {
  const labels = rows.map((r) => formatMoney(r.marketValue))
  return {
    animation: false,
    grid: { left: 8, right: 8, top: 4, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'item',
      formatter: (raw: unknown) => {
        const i = (raw as { dataIndex: number }).dataIndex
        const r = rows[i]
        return `${escapeHtml(r.name)}<br/>${escapeHtml(r.accountLabel)}<br/>${labels[i]}`
      },
    },
    xAxis: {
      type: 'value',
      show: false,
      max: (range: { max: number }) => range.max * 1.35,
    },
    yAxis: {
      type: 'category',
      inverse: true,
      data: rows.map((r) => r.label),
      axisTick: { show: false },
      axisLine: { lineStyle: { color: palette.grid } },
      axisLabel: { color: palette.text, width: 104, overflow: 'truncate' },
    },
    series: [
      {
        type: 'bar',
        name: 'Market value',
        barMaxWidth: 18,
        data: rows.map((r) => ({
          value: toChartNumber(r.marketValue),
          itemStyle: { color: palette.investments },
        })),
        label: {
          show: true,
          position: 'right',
          color: palette.text,
          formatter: (p: { dataIndex: number }) => labels[p.dataIndex],
        },
      },
    ],
  }
}
