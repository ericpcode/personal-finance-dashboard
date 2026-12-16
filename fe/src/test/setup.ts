import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'
import { echartsMock, resetCharts } from './echartsMock.ts'

// jsdom has no canvas, so ECharts is replaced for every test. Chart.test.tsx
// installs its own, more detailed fake.
vi.mock('@/lib/echarts.ts', () => ({ echarts: echartsMock }))

// jsdom has no ResizeObserver; Radix components use it for sizing.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub

afterEach(() => {
  cleanup()
  resetCharts()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  window.localStorage.clear()
  window.sessionStorage.clear()
  document.documentElement.classList.remove('dark')
})
