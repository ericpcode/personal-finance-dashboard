import type { MonthlySummary } from '@/api/schemas.ts'
import type { EChartsCoreOption } from '@/lib/echarts.ts'
import { compactAxisLabel, toChartNumber } from '@/lib/chartNumber.ts'
import type { ChartPalette } from '@/lib/chartColors.ts'
import { formatMonth, formatMonthShort, formatMoney } from '@/lib/money.ts'
import { spentView } from '@/features/overview/spend.ts'

type Months = MonthlySummary['months']

/**
 * Money in and money out per month as grouped bars, with the net as a line.
 * The same numbers and rules as the Overview's income vs spending card: money
 * out is the API's (negative) expenses flipped for display, refunds netted in.
 * Money out is striped and the net line is dashed with square markers, so no
 * series relies on color alone. Chart numbers are for drawing only; every
 * label and tooltip is formatted from the original strings.
 */
export function cashFlowOption(
  months: Months,
  palette: ChartPalette,
): EChartsCoreOption {
  return {
    animation: false,
    color: [palette.income, palette.spending, palette.netWorth],
    grid: { left: 8, right: 8, top: 16, bottom: 48, containLabel: true },
    legend: { bottom: 0, textStyle: { color: palette.text } },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (raw: unknown) => {
        const list = Array.isArray(raw) ? raw : [raw]
        const m = months[(list[0] as { dataIndex: number }).dataIndex]
        const out = spentView(m.expenses)
        return [
          formatMonth(m.month),
          `Money in: ${formatMoney(m.income)}`,
          `Money out: ${out.text}${out.netRefund ? ' (net refund)' : ''}`,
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
        name: 'Money in',
        type: 'bar',
        data: months.map((m) => toChartNumber(m.income)),
        itemStyle: { color: palette.income },
      },
      {
        name: 'Money out',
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
      {
        name: 'Net',
        type: 'line',
        data: months.map((m) => toChartNumber(m.net)),
        symbol: 'rect',
        symbolSize: 7,
        showSymbol: true,
        lineStyle: { color: palette.netWorth, type: 'dashed', width: 2 },
        itemStyle: { color: palette.netWorth },
      },
    ],
  }
}
