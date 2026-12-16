import type { EChartsCoreOption } from '@/lib/echarts.ts'
import { toChartNumber } from '@/lib/chartNumber.ts'
import type { ChartPalette } from '@/lib/chartColors.ts'
import { flipSign, formatMoney } from '@/lib/money.ts'
import { escapeHtml } from './spend.ts'
import type { CategoryRow } from './topCategories.ts'

export const ROW_HEIGHT = 34

/** Pixel height that fits the rows without squeezing them. */
export function categoriesHeight(rowCount: number): number {
  return rowCount * ROW_HEIGHT + 16
}

/**
 * Horizontal bars, biggest at the top, each with its amount written at the
 * end of the bar (direct labels, from the original strings). "Other" is gray;
 * Uncategorized has its name spelled out in the label.
 */
export function categoriesOption(
  rows: CategoryRow[],
  palette: ChartPalette,
): EChartsCoreOption {
  const labels = rows.map((r) => formatMoney(flipSign(r.amount)))
  return {
    animation: false,
    grid: { left: 8, right: 8, top: 4, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'item',
      formatter: (raw: unknown) => {
        const row = rows[(raw as { dataIndex: number }).dataIndex]
        const count = `${row.transactions} transaction${row.transactions === 1 ? '' : 's'}`
        return `${escapeHtml(row.name)}<br/>${labels[rows.indexOf(row)]}<br/>${count}`
      },
    },
    xAxis: {
      type: 'value',
      show: false,
      // Leave room on the right for the amount labels.
      max: (range: { max: number }) => range.max * 1.35,
    },
    yAxis: {
      type: 'category',
      inverse: true,
      data: rows.map((r) => r.name),
      axisTick: { show: false },
      axisLine: { lineStyle: { color: palette.grid } },
      axisLabel: {
        color: palette.text,
        width: 104,
        overflow: 'truncate',
      },
    },
    series: [
      {
        type: 'bar',
        barMaxWidth: 18,
        data: rows.map((r) => ({
          value: toChartNumber(flipSign(r.amount)),
          itemStyle: {
            color: r.kind === 'other' ? palette.other : palette.spending,
          },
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
