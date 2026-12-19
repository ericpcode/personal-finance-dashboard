/**
 * ECharts, tree-shaken: import from echarts/core and register only what the
 * app draws. Add a chart or component here when a page needs it (for example
 * BarChart or PieChart), nothing else gets bundled. Canvas renderer only, so
 * no inline SVG styles are needed under the Content-Security-Policy.
 */
import { BarChart, LineChart, PieChart } from 'echarts/charts'
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from 'echarts/components'
import * as echarts from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { DARK_PALETTE, LIGHT_PALETTE } from './chartColors.ts'

echarts.use([
  LineChart,
  BarChart,
  PieChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
])

const font =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'

// Base themes use the shared palette (series colors are also set explicitly
// by each chart's option builder, so a series has the same color everywhere).
for (const [name, palette] of [
  ['pfd-light', LIGHT_PALETTE],
  ['pfd-dark', DARK_PALETTE],
] as const) {
  echarts.registerTheme(name, {
    color: [
      palette.netWorth,
      palette.cash,
      palette.investments,
      palette.spending,
    ],
    backgroundColor: 'transparent',
    textStyle: { color: palette.text, fontFamily: font },
    axisPointer: { lineStyle: { color: palette.other } },
  })
}

export { echarts }
export type { EChartsCoreOption } from 'echarts/core'
