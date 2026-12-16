import { QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { vi } from 'vitest'
import App from '@/App.tsx'
import { createQueryClient } from '@/api/queryClient.ts'
import { AuthProvider } from '@/auth/AuthProvider.tsx'
import { ThemeProvider } from '@/theme/ThemeProvider.tsx'
import { TOKEN_KEY } from '@/lib/storage.ts'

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

/** The whole app with real providers, in memory routing, no retries. */
export function renderApp(options: { route?: string; token?: string } = {}) {
  if (options.token) window.sessionStorage.setItem(TOKEN_KEY, options.token)
  return render(
    <ThemeProvider>
      <QueryClientProvider client={createQueryClient({ retry: false })}>
        <AuthProvider>
          <MemoryRouter initialEntries={[options.route ?? '/']}>
            <App />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  )
}
