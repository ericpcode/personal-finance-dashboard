import type { NetWorth } from '@/api/schemas.ts'
import type { AllocationInput, AllocationSlice } from '@/lib/allocation.ts'
import type { ChartPalette } from '@/lib/chartColors.ts'
import { toChartNumber } from '@/lib/chartNumber.ts'
import type { EChartsCoreOption } from '@/lib/echarts.ts'
import { formatMoney, isZeroMoney } from '@/lib/money.ts'
import { escapeHtml } from './spend.ts'

/**
 * The buckets, from the API's investments split. Cash, liquid investments and
 * retirement are always listed; other investments only when not zero. Their
 * sum is total_assets by the API's own rule, so the shares are of total assets.
 * Credit card debt is not here: a chart cannot show a negative.
 */
export function allocationInputs(data: NetWorth): AllocationInput[] {
  const inputs: AllocationInput[] = [
    { key: 'cash', label: 'Cash', amount: data.cash },
    {
      key: 'liquid',
      label: 'Liquid investments',
      amount: data.investments_liquid,
    },
    {
      key: 'retirement',
      label: 'Retirement',
      amount: data.investments_retirement,
    },
  ]
  if (!isZeroMoney(data.investments_other)) {
    inputs.push({
      key: 'other',
      label: 'Other investments',
      amount: data.investments_other,
    })
  }
  return inputs
}

/** One fixed palette color per bucket, the same in every theme and chart. */
export function sliceColor(key: string, palette: ChartPalette): string {
  switch (key) {
    case 'cash':
      return palette.cash
    case 'liquid':
      return palette.investments
    case 'retirement':
      return palette.retirement
    default:
      return palette.other
  }
}

/**
 * The donut. Slices with nothing in them are left out (they would have no
 * area). Every amount and percentage shown comes from the original strings
 * and the exact percentage text; only the angle uses a number.
 */
export function allocationOption(
  slices: AllocationSlice[],
  palette: ChartPalette,
): EChartsCoreOption {
  const shown = slices.filter(
    (s) => s.units > 0n || toChartNumber(s.amount) > 0,
  )
  return {
    animation: false,
    tooltip: {
      trigger: 'item',
      formatter: (raw: unknown) => {
        const slice = shown[(raw as { dataIndex: number }).dataIndex]
        return `${escapeHtml(slice.label)}<br/>${formatMoney(slice.amount)}<br/>${slice.percent}`
      },
    },
    series: [
      {
        type: 'pie',
        radius: ['58%', '84%'],
        center: ['50%', '50%'],
        // The card's own color between slices, so they never touch.
        itemStyle: { borderColor: palette.background, borderWidth: 3 },
        label: { show: false },
        labelLine: { show: false },
        emphasis: { scale: false },
        data: shown.map((s) => ({
          name: s.label,
          value: toChartNumber(s.amount),
          itemStyle: { color: sliceColor(s.key, palette) },
        })),
      },
    ],
  }
}
