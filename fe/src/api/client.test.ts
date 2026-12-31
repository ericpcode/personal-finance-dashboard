import { describe, expect, it, vi } from 'vitest'
import {
  accountsFixture,
  jsonResponse,
  netWorthFixture,
} from '@/test/fixtures.ts'
import { mockFetch } from '@/test/render.tsx'
import { createHttpClient, verifyToken } from './client.ts'
import { ApiError } from './errors.ts'

const TOKEN = 'test-token-not-a-real-secret-0123456789'

describe('createHttpClient', () => {
  it('sends the bearer token and safe request options', async () => {
    const fetchMock = mockFetch(() => jsonResponse(netWorthFixture))
    await createHttpClient({ token: TOKEN }).getNetWorth()

    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('/api/net-worth')
    expect(init?.method).toBe('GET')
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${TOKEN}` })
    expect(init?.credentials).toBe('omit')
    expect(init?.cache).toBe('no-store')
    expect(init?.referrerPolicy).toBe('no-referrer')
  })

  it('never puts the token in the URL', async () => {
    const fetchMock = mockFetch(() => jsonResponse(netWorthFixture))
    await createHttpClient({ token: TOKEN }).getNetWorth({ date: '2026-06-15' })
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      '/api/net-worth?date=2026-06-15',
    )
  })

  it('builds query strings, leaving out unset options', async () => {
    const fetchMock = mockFetch(() =>
      jsonResponse({ items: [], next_cursor: null }),
    )
    await createHttpClient({ token: TOKEN }).getTransactions({
      limit: 25,
      flowType: 'expense',
      accountId: 'a1',
    })
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      '/api/transactions?limit=25&account_id=a1&flow_type=expense',
    )
  })

  it('sends sort only when it is not the default, and never to the summary', async () => {
    const fetchMock = mockFetch((url) =>
      url.startsWith('/api/transactions/summary')
        ? jsonResponse({
            basis: 'income_expense',
            count: 0,
            money_in: '0.00',
            money_out: '0.00',
            net: '0.00',
            excluded_pending: 0,
            excluded_transfers: 0,
          })
        : jsonResponse({ items: [], next_cursor: null }),
    )
    const client = createHttpClient({ token: TOKEN })
    await client.getTransactions({ sort: 'amount_desc', cursor: 'c1' })
    await client.getTransactions({ sort: 'amount_asc' })
    await client.getTransactions({ sort: 'newest' })
    await client.getTransactionSummary({ flowType: 'expense' })
    const urls = fetchMock.mock.calls.map(([u]) => String(u))
    expect(urls).toEqual([
      '/api/transactions?sort=amount_desc&cursor=c1',
      '/api/transactions?sort=amount_asc',
      '/api/transactions',
      '/api/transactions/summary?flow_type=expense',
    ])
  })

  it('sends uncategorized=true only when asked, and never false', async () => {
    const fetchMock = mockFetch(() =>
      jsonResponse({ items: [], next_cursor: null }),
    )
    const client = createHttpClient({ token: TOKEN })
    await client.getTransactions({ uncategorized: true, flowType: 'expense' })
    await client.getTransactions({ uncategorized: false })
    await client.getTransactions({})
    const urls = fetchMock.mock.calls.map(([u]) => String(u))
    const query = (u: string) =>
      Object.fromEntries(new URL(u, 'http://x').searchParams)
    expect(query(urls[0])).toEqual({
      uncategorized: 'true',
      flow_type: 'expense',
    })
    // False and unset both leave the parameter out (the API accepts only "true").
    expect(urls[1]).toBe('/api/transactions')
    expect(urls[2]).toBe('/api/transactions')
  })

  it('gets the category tree and checks its shape', async () => {
    const body = {
      categories: [
        { id: 'c1', name: 'Food', parent_id: null },
        { id: 'c2', name: 'Dining', parent_id: 'c1' },
      ],
    }
    const fetchMock = mockFetch(() => jsonResponse(body))
    const client = createHttpClient({ token: TOKEN })
    await expect(client.getCategories()).resolves.toEqual(body)
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/categories')
    mockFetch(() => jsonResponse({ categories: [{ id: 'c1', name: 5 }] }))
    await expect(
      createHttpClient({ token: TOKEN }).getCategories(),
    ).rejects.toMatchObject({ kind: 'invalid_response' })
  })

  it('uses the configured base URL', async () => {
    const fetchMock = mockFetch(() => jsonResponse(accountsFixture))
    await createHttpClient({
      token: TOKEN,
      baseUrl: 'https://api.example.com/',
    }).getAccounts()
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'https://api.example.com/api/accounts',
    )
  })

  it('calls onUnauthorized and throws on 401', async () => {
    mockFetch(() => jsonResponse({ error: { code: 'unauthorized' } }, 401))
    const onUnauthorized = vi.fn()
    const client = createHttpClient({ token: TOKEN, onUnauthorized })
    await expect(client.getAccounts()).rejects.toMatchObject({
      kind: 'unauthorized',
    })
    expect(onUnauthorized).toHaveBeenCalledOnce()
  })

  it('maps other statuses to generic error kinds', async () => {
    const client = createHttpClient({ token: TOKEN })
    mockFetch(() => jsonResponse({}, 400))
    await expect(client.getAccounts()).rejects.toMatchObject({
      kind: 'bad_request',
    })
    mockFetch(() => jsonResponse({}, 500))
    await expect(client.getAccounts()).rejects.toMatchObject({ kind: 'server' })
    mockFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    await expect(client.getAccounts()).rejects.toMatchObject({
      kind: 'network',
    })
  })

  it('rejects a response in the wrong shape instead of passing it on', async () => {
    mockFetch(() => jsonResponse({ ...netWorthFixture, net_worth: undefined }))
    const error = await createHttpClient({ token: TOKEN })
      .getNetWorth()
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ kind: 'invalid_response' })
    expect((error as ApiError).paths).toContain('net_worth')
  })

  it('rejects money sent as a JSON number', async () => {
    mockFetch(() => jsonResponse({ ...netWorthFixture, cash: 1000 }))
    await expect(
      createHttpClient({ token: TOKEN }).getNetWorth(),
    ).rejects.toMatchObject({ kind: 'invalid_response' })
  })

  it('rejects a body that is not JSON', async () => {
    mockFetch(() => new Response('<html>oops</html>', { status: 200 }))
    await expect(
      createHttpClient({ token: TOKEN }).getAccounts(),
    ).rejects.toMatchObject({ kind: 'invalid_response' })
  })

  it('keeps tokens and response data out of errors and logs', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
      (method) => vi.spyOn(console, method),
    )
    mockFetch(() =>
      jsonResponse({ ...netWorthFixture, cash: 'SECRET-VALUE-123' }),
    )
    const error = (await createHttpClient({ token: TOKEN })
      .getNetWorth()
      .catch((e: unknown) => e)) as ApiError
    const text = `${error.message} ${error.paths.join(' ')} ${String(error.stack)}`
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain('SECRET-VALUE-123')
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })

  it('parses a valid response', async () => {
    mockFetch(() => jsonResponse(netWorthFixture))
    const data = await createHttpClient({ token: TOKEN }).getNetWorth()
    expect(data.net_worth).toBe('3100.00')
    expect(typeof data.net_worth).toBe('string')
  })
})

describe('verifyToken', () => {
  it('resolves when the server accepts the token', async () => {
    const fetchMock = mockFetch(() => jsonResponse(accountsFixture))
    await expect(verifyToken(TOKEN)).resolves.toBeUndefined()
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/accounts')
  })

  it('rejects with unauthorized when it does not', async () => {
    mockFetch(() => jsonResponse({}, 401))
    await expect(verifyToken(TOKEN)).rejects.toMatchObject({
      kind: 'unauthorized',
    })
  })
})

describe('an empty token (development only)', () => {
  it('sends no Authorization header at all', async () => {
    const fetchMock = mockFetch(() => jsonResponse({ accounts: [] }))
    await createHttpClient({ token: '' }).getAccounts()
    const init = fetchMock.mock.calls[0][1]
    expect(init?.headers).not.toHaveProperty('Authorization')
  })

  it('still sends the Bearer header for a real token', async () => {
    const fetchMock = mockFetch(() => jsonResponse({ accounts: [] }))
    await createHttpClient({ token: 'fake-token' }).getAccounts()
    expect(
      (fetchMock.mock.calls[0][1]?.headers as Record<string, string>)
        .Authorization,
    ).toBe('Bearer fake-token')
  })
})
