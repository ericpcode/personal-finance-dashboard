import { useEffect, useRef } from 'react'
import type { ECharts } from 'echarts/core'
import { echarts, type EChartsCoreOption } from '@/lib/echarts.ts'
import { useTheme } from '@/theme/ThemeProvider.tsx'
import { cn } from '@/lib/utils.ts'

type ChartProps = {
  option: EChartsCoreOption
  /** Screen-reader description of what the chart shows. */
  ariaLabel: string
  className?: string
  /** Pixel height; default is 16rem. */
  height?: number
}

/**
 * A reusable ECharts canvas.
 * - Resizes with its container (ResizeObserver).
 * - Re-creates the chart when the light/dark theme changes.
 * - Disposes the chart on unmount so nothing leaks.
 * Money values passed in `option` must already be chart numbers (see
 * toChartNumber); text shown to the user should come from formatMoney.
 */
export function Chart({ option, ariaLabel, className, height }: ChartProps) {
  const { resolved } = useTheme()
  const container = useRef<HTMLDivElement>(null)
  const chart = useRef<ECharts | null>(null)
  const latest = useRef(option)

  // Declared before the effect that creates the chart, so a new instance
  // always starts from the newest option.
  useEffect(() => {
    latest.current = option
  }, [option])

  // Create (and on theme change, re-create) the chart instance.
  useEffect(() => {
    const element = container.current
    if (!element) return
    const instance = echarts.init(
      element,
      resolved === 'dark' ? 'pfd-dark' : 'pfd-light',
    )
    chart.current = instance
    instance.setOption(latest.current)

    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => instance.resize())
      observer.observe(element)
    }
    return () => {
      observer?.disconnect()
      instance.dispose()
      chart.current = null
    }
  }, [resolved])

  // Apply new options to the existing instance.
  useEffect(() => {
    chart.current?.setOption(option, true)
  }, [option])

  return (
    <div
      ref={container}
      role="img"
      aria-label={ariaLabel}
      style={height ? { height } : undefined}
      className={cn('h-64 w-full', className)}
    />
  )
}
