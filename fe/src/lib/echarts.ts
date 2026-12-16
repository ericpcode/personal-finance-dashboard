/**
 * ECharts, tree-shaken: import from echarts/core and register only what the
 * app draws. Add a chart or component here when a page needs it (for example
 * BarChart or PieChart), nothing else gets bundled. Canvas renderer only, so
 * no inline SVG styles are needed under the Content-Security-Policy.
 */
import { LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import * as echarts from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'

echarts.use([LineChart, GridComponent, TooltipComponent, CanvasRenderer])

const font =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'

// One accent line color, neutral text and grid. Light and dark variants.
echarts.registerTheme('pfd-light', {
  color: ['#2a55a8', '#6b7280', '#9ca3af'],
  backgroundColor: 'transparent',
  textStyle: { color: '#525252', fontFamily: font },
  axisPointer: { lineStyle: { color: '#a3a3a3' } },
})
echarts.registerTheme('pfd-dark', {
  color: ['#7ca7f0', '#9ca3af', '#6b7280'],
  backgroundColor: 'transparent',
  textStyle: { color: '#b8b8b8', fontFamily: font },
  axisPointer: { lineStyle: { color: '#737373' } },
})

export { echarts }
export type { EChartsCoreOption } from 'echarts/core'
