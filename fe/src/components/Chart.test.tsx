import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider.tsx'
import { Chart } from './Chart.tsx'

// jsdom has no canvas, so ECharts itself is replaced by a recording fake.
const instance = vi.hoisted(() => ({
  setOption: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
}))
const init = vi.hoisted(() => vi.fn())
vi.mock('@/lib/echarts.ts', () => ({ echarts: { init } }))

const observers: {
  callback: () => void
  disconnect: ReturnType<typeof vi.fn>
}[] = []

beforeEach(() => {
  Object.values(instance).forEach((fn) => fn.mockReset())
  init.mockReset().mockReturnValue(instance)
  observers.length = 0
  vi.stubGlobal(
    'ResizeObserver',
    class {
      disconnect = vi.fn()
      constructor(callback: () => void) {
        observers.push({ callback, disconnect: this.disconnect })
      }
      observe() {}
      unobserve() {}
    },
  )
})

const option = { series: [{ type: 'line', data: [1, 2] }] }

function ThemeSwitch() {
  const { setPreference } = useTheme()
  return <button onClick={() => setPreference('dark')}>dark</button>
}

describe('Chart', () => {
  it('initialises with the light theme and the option, with an accessible label', () => {
    const { getByRole } = render(
      <ThemeProvider>
        <Chart option={option} ariaLabel="Net worth over time" />
      </ThemeProvider>,
    )
    expect(
      getByRole('img', { name: 'Net worth over time' }),
    ).toBeInTheDocument()
    expect(init).toHaveBeenCalledWith(expect.any(HTMLElement), 'pfd-light')
    expect(instance.setOption).toHaveBeenCalledWith(option)
  })

  it('resizes with its container', () => {
    render(
      <ThemeProvider>
        <Chart option={option} ariaLabel="x" />
      </ThemeProvider>,
    )
    observers[0].callback()
    expect(instance.resize).toHaveBeenCalled()
  })

  it('applies a changed option without recreating the chart', () => {
    const { rerender } = render(
      <ThemeProvider>
        <Chart option={option} ariaLabel="x" />
      </ThemeProvider>,
    )
    const next = { series: [{ type: 'line', data: [3] }] }
    rerender(
      <ThemeProvider>
        <Chart option={next} ariaLabel="x" />
      </ThemeProvider>,
    )
    expect(init).toHaveBeenCalledTimes(1)
    expect(instance.setOption).toHaveBeenLastCalledWith(next, true)
  })

  it('recreates the chart when the theme changes, disposing the old one', async () => {
    const { getByText } = render(
      <ThemeProvider>
        <ThemeSwitch />
        <Chart option={option} ariaLabel="x" />
      </ThemeProvider>,
    )
    getByText('dark').click()
    await vi.waitFor(() => expect(init).toHaveBeenCalledTimes(2))
    expect(init).toHaveBeenLastCalledWith(expect.any(HTMLElement), 'pfd-dark')
    expect(instance.dispose).toHaveBeenCalledTimes(1)
  })

  it('disposes the chart and stops observing on unmount', () => {
    const { unmount } = render(
      <ThemeProvider>
        <Chart option={option} ariaLabel="x" />
      </ThemeProvider>,
    )
    unmount()
    expect(instance.dispose).toHaveBeenCalledTimes(1)
    expect(observers[0].disconnect).toHaveBeenCalled()
  })
})
