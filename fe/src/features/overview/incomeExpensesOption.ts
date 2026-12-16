import type { MonthlySummary } from '@/api/schemas.ts'
import type { EChartsCoreOption } from '@/lib/echarts.ts'
import { compactAxisLabel, toChartNumber } from '@/lib/chartNumber.ts'
import type { ChartPalette } from '@/lib/chartColors.ts'
import { formatMonth, formatMonthShort, formatMoney } from '@/lib/money.ts'
import { spentView } from './spend.ts'

type Months = MonthlySummary['months']

/**
 * Income and spending per month as grouped bars. Spending is plotted as a
 * positive bar (the API's negative expenses, flipped for display) and is
 * striped, so the two series differ by pattern as well as color.
 */
export function incomeExpensesOption(
  months: Months,
  palette: ChartPalette,
): EChartsCoreOption {
  return {
    animation: false,
    color: [palette.income, palette.spending],
    grid: { left: 8, right: 8, top: 16, bottom: 48, containLabel: true },
    legend: { bottom: 0, textStyle: { color: palette.text } },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (raw: unknown) => {
        const list = Array.isArray(raw) ? raw : [raw]
        const m = months[(list[0] as { dataIndex: number }).dataIndex]
        const spent = spentView(m.expenses)
        return [
          formatMonth(m.month),
          `Income: ${formatMoney(m.income)}`,
          `Spent: ${spent.text}${spent.netRefund ? ' (net refund)' : ''}`,
          `Net: ${formatMoney(m.net)}`,
        ].join('<br/>')
      },
    },
    xAxis: {
      type: 'category',
      data: months.map((m) => m.month),
      axisLabel: {
        color: palette.text,
        hideOverlap: true,
        formatter: (value: string) => formatMonthShort(value),
      },
      axisLine: { lineStyle: { color: palette.grid } },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: palette.text, formatter: compactAxisLabel },
      splitLine: { lineStyle: { color: palette.grid } },
    },
    series: [
      {
        name: 'Income',
        type: 'bar',
        data: months.map((m) => toChartNumber(m.income)),
        itemStyle: { color: palette.income },
      },
      {
        name: 'Spent',
        type: 'bar',
        data: months.map((m) => toChartNumber(spentView(m.expenses).amount)),
        itemStyle: {
          color: palette.spending,
          // Diagonal stripes: a second cue besides color.
          decal: {
            symbol: 'rect',
            symbolSize: 1,
            rotation: Math.PI / 4,
            dashArrayX: [1, 0],
            dashArrayY: [2, 4],
            color: 'rgba(255,255,255,0.55)',
          },
        },
      },
    ],
  }
}
