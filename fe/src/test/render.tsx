import { QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { vi } from 'vitest'
import App from '@/App.tsx'
import { createQueryClient } from '@/api/queryClient.ts'
import { AuthProvider } from '@/auth/AuthProvider.tsx'
import { ThemeProvider } from '@/theme/ThemeProvider.tsx'
import { TOKEN_KEY } from '@/lib/storage.ts'
import {
  accountsFixture,
  cashFixture,
  historyFixture,
  jsonResponse,
  netWorthFixture,
  spendingFixture,
  summaryFixture,
} from './fixtures.ts'

/** Replace fetch with a mock. The handler receives the URL and request init. */
export function mockFetch(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init ?? {})),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** Real providers, in memory routing, no retries, around any element. */
export function renderWithProviders(
  ui: ReactElement,
  options: { route?: string; token?: string } = {},
) {
  if (options.token) window.sessionStorage.setItem(TOKEN_KEY, options.token)
  return render(
    <ThemeProvider>
      <QueryClientProvider client={createQueryClient({ retry: false })}>
        <AuthProvider>
          <MemoryRouter initialEntries={[options.route ?? '/']}>
            {ui}
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  )
}

/** The whole app with real providers, in memory routing, no retries. */
export function renderApp(options: { route?: string; token?: string } = {}) {
  return renderWithProviders(<App />, options)
}

type Route = unknown | ((url: string) => Response)
type Routes = Partial<
  Record<
    'accounts' | 'cash' | 'netWorth' | 'history' | 'summary' | 'spending',
    Route
  >
>

/**
 * A fake API with one fixture per endpoint. Override any endpoint with a body
 * (served as 200 JSON) or a function returning a Response (for errors).
 */
export function mockApi(routes: Routes = {}) {
  const table: [string, keyof Routes, unknown][] = [
    ['/api/net-worth/history', 'history', historyFixture(30)],
    ['/api/net-worth', 'netWorth', netWorthFixture],
    ['/api/summary/monthly', 'summary', summaryFixture],
    ['/api/spending/categories', 'spending', spendingFixture],
    ['/api/accounts', 'accounts', accountsFixture],
    ['/api/cash', 'cash', cashFixture],
  ]
  return mockFetch((url) => {
    const path = url.split('?')[0]
    const hit = table.find(([prefix]) => path === prefix)
    if (!hit) return jsonResponse({}, 404)
    const route = routes[hit[1]] ?? hit[2]
    return typeof route === 'function'
      ? (route as (u: string) => Response)(url)
      : jsonResponse(route)
  })
}

/** The query string of a fetch call as an object. */
export function paramsOf(url: unknown): Record<string, string> {
  return Object.fromEntries(new URL(String(url), 'http://x').searchParams)
}
