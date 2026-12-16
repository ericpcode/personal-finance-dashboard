import { vi } from 'vitest'

/** A recording stand-in for an ECharts instance (jsdom has no canvas). */
export type FakeChart = {
  option: Record<string, unknown> | undefined
  disposed: boolean
}

/** Every chart created since the last reset, in creation order. */
export const charts: FakeChart[] = []

export const echartsMock = {
  init: vi.fn(() => {
    const record: FakeChart = { option: undefined, disposed: false }
    charts.push(record)
    return {
      setOption: (option: Record<string, unknown>) => {
        record.option = option
      },
      resize: () => {},
      dispose: () => {
        record.disposed = true
      },
    }
  }),
}

export function resetCharts() {
  charts.length = 0
  echartsMock.init.mockClear()
}

/** The latest option of the chart whose series has this name (or type). */
export function optionWithSeries(name: string) {
  const live = [...charts].reverse().find((c) => {
    const series = (c.option?.series ?? []) as { name?: string }[]
    return !c.disposed && series.some((s) => s.name === name)
  })
  return live?.option as
    | {
        series: { name?: string; data: unknown[]; showSymbol?: boolean }[]
        tooltip: { formatter: (p: unknown) => string }
        [key: string]: unknown
      }
    | undefined
}
