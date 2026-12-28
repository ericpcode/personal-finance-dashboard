import { afterEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, netWorthFixture } from '@/test/fixtures.ts'
import { mockFetch } from '@/test/render.tsx'
import { createHttpClient } from './client.ts'
import {
  createLazyDemoClient,
  DEMO_ERRORS,
  readDemoError,
} from './demoClient.ts'
import { ApiError } from './errors.ts'

const TOKEN = 'test-token-not-a-real-secret-0123456789'
afterEach(() => {
  vi.restoreAllMocks()
  window.history.replaceState({}, '', '/')
})

describe('readDemoError', () => {
  it('reads only the names it knows', () => {
    for (const name of DEMO_ERRORS) {
      expect(readDemoError(`?demo-error=${name}`)).toBe(name)
    }
    expect(readDemoError('?demo-error=SECRET')).toBeUndefined()
    expect(readDemoError('?demo-error=')).toBeUndefined()
    expect(readDemoError('?other=server')).toBeUndefined()
    expect(readDemoError('')).toBeUndefined()
  })
})

describe('the demo client with ?demo-error', () => {
  const failure = (promise: Promise<unknown>) =>
    promise.catch((e: unknown) => e) as Promise<ApiError>

  it.each([
    ['schema_out_of_date', 'unavailable', 503],
    ['database_unavailable', 'unavailable', 503],
    ['query_timeout', 'unavailable', 503],
    ['server', 'server', 500],
    ['not_found', 'not_found', 404],
    ['bad_request', 'bad_request', 400],
    ['network', 'network', undefined],
    ['timeout', 'timeout', undefined],
    ['bad_response', 'invalid_response', 200],
  ] as const)('%s fails with kind %s', async (name, kind, status) => {
    const client = createLazyDemoClient(`?demo-error=${name}`)
    const e = await failure(client.getNetWorth())
    expect(e).toBeInstanceOf(ApiError)
    expect(e).toMatchObject({ kind, status, path: '/net-worth' })
    if (kind === 'unavailable') expect(e.reason).toBe(name)
    if (status && status >= 400) expect(e.ref).toBe('0badc0de')
  })

  it('fails every endpoint, each with its own path', async () => {
    const client = createLazyDemoClient('?demo-error=server')
    const paths = (
      await Promise.all([
        failure(client.getAccounts()),
        failure(client.getCategories()),
        failure(client.getNetWorth()),
        failure(client.getNetWorthHistory()),
        failure(client.getMonthlySummary()),
        failure(client.getSpendingByCategory()),
        failure(client.getTransactions()),
        failure(client.getHoldings()),
        failure(client.getCash()),
        failure(client.getTransactionSummary()),
      ])
    ).map((e) => e.path)
    expect(paths).toEqual([
      '/accounts',
      '/categories',
      '/net-worth',
      '/net-worth/history',
      '/summary/monthly',
      '/spending/categories',
      '/transactions',
      '/holdings',
      '/cash',
      '/transactions/summary',
    ])
  })

  it('works normally without it, and with an unknown value', async () => {
    for (const search of ['', '?demo-error=SECRET']) {
      const accounts = await createLazyDemoClient(search).getAccounts()
      expect(accounts.accounts.length).toBeGreaterThan(0)
    }
  })

  it('reads the URL once, when the demo starts', async () => {
    window.history.replaceState({}, '', '/?demo-error=server')
    const client = createLazyDemoClient()
    window.history.replaceState({}, '', '/')
    expect(await failure(client.getAccounts())).toMatchObject({
      kind: 'server',
    })
  })
})

describe('the real client ignores ?demo-error', () => {
  it('succeeds and does not fail, whatever the URL says', async () => {
    for (const name of DEMO_ERRORS) {
      window.history.replaceState({}, '', `/?demo-error=${name}`)
      const fetchMock = mockFetch(() => jsonResponse(netWorthFixture))
      const data = await createHttpClient({ token: TOKEN }).getNetWorth()
      expect(data.net_worth).toBe('3100.00')
      expect(fetchMock).toHaveBeenCalledOnce()
    }
  })

  it('does not send it to the server', async () => {
    window.history.replaceState({}, '', '/?demo-error=server')
    const fetchMock = mockFetch(() => jsonResponse(netWorthFixture))
    await createHttpClient({ token: TOKEN }).getNetWorth()
    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain('demo-error')
  })

  it('a real server error is reported as itself, not as the simulated one', async () => {
    window.history.replaceState({}, '', '/?demo-error=network')
    mockFetch(() => jsonResponse({ error: { code: 'internal_error' } }, 500))
    const e = await createHttpClient({ token: TOKEN })
      .getNetWorth()
      .catch((x: unknown) => x as ApiError)
    expect(e).toMatchObject({ kind: 'server', status: 500 })
  })
})
