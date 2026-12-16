import type { NetWorthHistory } from '@/api/schemas.ts'
import type { EChartsCoreOption } from '@/lib/echarts.ts'
import { compactAxisLabel, toChartNumber } from '@/lib/chartNumber.ts'
import type { ChartPalette } from '@/lib/chartColors.ts'
import { formatDate, formatDateShort, formatMoney } from '@/lib/money.ts'

type Points = NetWorthHistory['points']

/** With this many points or fewer, every day gets a marker. */
export const MARKER_THRESHOLD = 60

export const SERIES = [
  { key: 'net_worth', name: 'Net worth' },
  { key: 'cash', name: 'Cash' },
  { key: 'investments', name: 'Investments (not liquid)' },
] as const

/**
 * Net worth, cash, and investments over time. Investments is dashed with
 * square markers (and named "not liquid") so it never relies on color alone.
 * Tooltips are built from the original money strings.
 */
export function historyOption(
  points: Points,
  palette: ChartPalette,
): EChartsCoreOption {
  const showSymbol = points.length <= MARKER_THRESHOLD
  const line = (
    name: string,
    values: string[],
    color: string,
    extra: Record<string, unknown>,
  ) => ({
    name,
    type: 'line',
    data: values.map(toChartNumber),
    showSymbol,
    symbolSize: 7,
    lineStyle: { color, width: 2 },
    itemStyle: { color },
    ...extra,
  })

  return {
    animation: false,
    color: [palette.netWorth, palette.cash, palette.investments],
    grid: { left: 8, right: 16, top: 16, bottom: 48, containLabel: true },
    legend: {
      bottom: 0,
      textStyle: { color: palette.text },
      itemWidth: 24,
    },
    tooltip: {
      trigger: 'axis',
      // No style="" attributes in the HTML: the Content-Security-Policy
      // does not allow inline styles.
      formatter: (raw: unknown) => {
        const list = Array.isArray(raw) ? raw : [raw]
        const index = (list[0] as { dataIndex: number }).dataIndex
        const p = points[index]
        return [
          formatDate(p.date),
          `Net worth: ${formatMoney(p.net_worth)}`,
          `Cash: ${formatMoney(p.cash)}`,
          `Investments (not liquid): ${formatMoney(p.investments)}`,
        ].join('<br/>')
      },
    },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: points.map((p) => p.date),
      axisLabel: {
        color: palette.text,
        hideOverlap: true,
        formatter: (value: string) => formatDateShort(value),
      },
      axisLine: { lineStyle: { color: palette.grid } },
    },
    yAxis: {
      type: 'value',
      scale: true,
      axisLabel: { color: palette.text, formatter: compactAxisLabel },
      splitLine: { lineStyle: { color: palette.grid } },
    },
    series: [
      line(
        'Net worth',
        points.map((p) => p.net_worth),
        palette.netWorth,
        {
          symbol: 'circle',
          lineStyle: { color: palette.netWorth, width: 3 },
        },
      ),
      line(
        'Cash',
        points.map((p) => p.cash),
        palette.cash,
        {
          symbol: 'diamond',
        },
      ),
      line(
        'Investments (not liquid)',
        points.map((p) => p.investments),
        palette.investments,
        {
          symbol: 'rect',
          lineStyle: { color: palette.investments, width: 2, type: 'dashed' },
        },
      ),
    ],
  }
}
