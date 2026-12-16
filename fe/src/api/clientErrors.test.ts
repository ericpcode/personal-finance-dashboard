import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, netWorthFixture } from '@/test/fixtures.ts'
import { mockFetch } from '@/test/render.tsx'
import { createHttpClient, verifyToken } from './client.ts'
import { ApiError } from './errors.ts'

const TOKEN = 'test-token-not-a-real-secret-0123456789'

let warn: ReturnType<typeof vi.spyOn>
let error: ReturnType<typeof vi.spyOn>
let other: ReturnType<typeof vi.spyOn>[]
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  error = vi.spyOn(console, 'error').mockImplementation(() => {})
  other = (['log', 'info', 'debug'] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {}),
  )
})
afterEach(() => vi.restoreAllMocks())

const failure = async (promise: Promise<unknown>) =>
  (await promise.catch((e: unknown) => e)) as ApiError

const body = (code: string, extra: Record<string, unknown> = {}) => ({
  error: { status: 0, code, message: 'text', ref: '9f3c01ab', ...extra },
})

describe('error responses', () => {
  it.each([
    [400, 'invalid_request', 'bad_request'],
    [404, 'not_found', 'not_found'],
    [500, 'internal_error', 'server'],
  ] as const)('%i -> kind %s with code and ref', async (status, code, kind) => {
    mockFetch(() => jsonResponse(body(code), status))
    const e = await failure(createHttpClient({ token: TOKEN }).getAccounts())
    expect(e).toBeInstanceOf(ApiError)
    expect(e).toMatchObject({
      kind,
      status,
      code,
      ref: '9f3c01ab',
      path: '/accounts',
    })
    expect(e.reason).toBeUndefined()
  })

  it.each(['schema_out_of_date', 'database_unavailable', 'query_timeout'])(
    '503 with reason %s',
    async (reason) => {
      mockFetch(() =>
        jsonResponse(body('service_unavailable', { reason }), 503),
      )
      const e = await failure(createHttpClient({ token: TOKEN }).getNetWorth())
      expect(e).toMatchObject({
        kind: 'unavailable',
        status: 503,
        code: 'service_unavailable',
        reason,
        ref: '9f3c01ab',
        path: '/net-worth',
      })
    },
  )

  it('a 503 from something that is not our backend is still "unavailable"', async () => {
    mockFetch(() => new Response('<html>Bad gateway</html>', { status: 503 }))
    const e = await failure(createHttpClient({ token: TOKEN }).getAccounts())
    expect(e).toMatchObject({ kind: 'unavailable', status: 503 })
    expect(e.code).toBeUndefined()
    expect(e.ref).toBeUndefined()
  })

  it('an old backend (no body fields) behaves as before', async () => {
    mockFetch(() => jsonResponse({ error: { code: 'internal_error' } }, 500))
    const e = await failure(createHttpClient({ token: TOKEN }).getAccounts())
    expect(e).toMatchObject({ kind: 'server', status: 500 })
    expect(e.ref).toBeUndefined()
  })

  it('ignores a hostile body', async () => {
    const hostile = [
      jsonResponse(
        body('SECRET_code', { ref: 'x'.repeat(5000), reason: 'SECRET_reason' }),
        503,
      ),
      jsonResponse(body('service_unavailable', { ref: '<script>' }), 503),
      new Response('not json at all', { status: 500 }),
      new Response(JSON.stringify([1, 2, 3]), { status: 500 }),
    ]
    for (const response of hostile) {
      mockFetch(() => response.clone())
      const e = await failure(createHttpClient({ token: TOKEN }).getAccounts())
      expect(e).toBeInstanceOf(ApiError)
      expect(e.ref).toBeUndefined()
      expect(e.reason).toBeUndefined()
      expect(JSON.stringify(e)).not.toMatch(/SECRET|script|xxxxx/)
    }
  })

  it('a reason on a 500 is ignored', async () => {
    mockFetch(() =>
      jsonResponse(
        body('internal_error', { reason: 'schema_out_of_date' }),
        500,
      ),
    )
    const e = await failure(createHttpClient({ token: TOKEN }).getAccounts())
    expect(e.reason).toBeUndefined()
  })
})

describe('network and timeout are different failures', () => {
  it('a timeout (AbortSignal.timeout) is kind timeout', async () => {
    mockFetch(() => {
      throw new DOMException('The operation timed out.', 'TimeoutError')
    })
    const e = await failure(createHttpClient({ token: TOKEN }).getAccounts())
    expect(e).toMatchObject({ kind: 'timeout', path: '/accounts' })
    expect(e.message).toBe('The server took too long to respond.')
  })

  it('anything else that stops the request is kind network', async () => {
    for (const thrown of [
      new TypeError('Failed to fetch'),
      new DOMException('aborted', 'AbortError'),
      'a string',
    ]) {
      mockFetch(() => {
        throw thrown
      })
      const e = await failure(createHttpClient({ token: TOKEN }).getAccounts())
      expect(e).toMatchObject({ kind: 'network', path: '/accounts' })
      expect(e.message).toBe('Could not reach the server.')
    }
  })
})

describe('a bad response', () => {
  it('keeps issue paths and issue codes, never messages or received values', async () => {
    mockFetch(() =>
      jsonResponse({
        ...netWorthFixture,
        cash: 'SECRET-RECEIVED-VALUE',
        net_worth: 5,
      }),
    )
    const e = await failure(createHttpClient({ token: TOKEN }).getNetWorth())
    expect(e.kind).toBe('invalid_response')
    expect(e.paths).toEqual(expect.arrayContaining(['net_worth']))
    expect(e.issueCodes.length).toBeGreaterThan(0)
    for (const code of e.issueCodes) expect(code).toMatch(/^[a-z_]+$/)
    expect(JSON.stringify(e)).not.toContain('SECRET')
    expect(`${e.message} ${e.stack}`).not.toContain('SECRET')
  })
})

describe('401', () => {
  it('still locks the app, then logs one line that has no token', async () => {
    mockFetch(() => jsonResponse(body('unauthorized'), 401))
    const order: string[] = []
    warn.mockImplementation(() => order.push('log'))
    const onUnauthorized = vi.fn(() => order.push('lock'))
    const e = await failure(
      createHttpClient({ token: TOKEN, onUnauthorized }).getAccounts(),
    )
    expect(e).toMatchObject({ kind: 'unauthorized', status: 401 })
    expect(onUnauthorized).toHaveBeenCalledOnce()
    expect(order).toEqual(['lock', 'log'])
    expect(warn).toHaveBeenCalledOnce()
    expect(error).not.toHaveBeenCalled()
    const line = String(warn.mock.calls[0]?.[0])
    expect(line).toBe(
      '[api] request failed kind=unauthorized status=401 code=unauthorized ref=9f3c01ab path=/accounts attempt=1',
    )
    expect(line).not.toContain(TOKEN)
  })
})

describe('verifyToken', () => {
  it('logs a failed check (server problem) once, with the unlock path', async () => {
    mockFetch(() =>
      jsonResponse(
        body('service_unavailable', { reason: 'database_unavailable' }),
        503,
      ),
    )
    await expect(verifyToken(TOKEN)).rejects.toMatchObject({
      kind: 'unavailable',
      reason: 'database_unavailable',
    })
    expect(error).toHaveBeenCalledOnce()
    expect(String(error.mock.calls[0]?.[0])).toContain(
      'reason=database_unavailable ref=9f3c01ab path=/accounts attempt=1',
    )
  })

  it('does not log a wrong token twice', async () => {
    mockFetch(() => jsonResponse(body('unauthorized'), 401))
    await expect(verifyToken(TOKEN)).rejects.toMatchObject({
      kind: 'unauthorized',
    })
    expect(warn).toHaveBeenCalledOnce()
  })
})

describe('leak test', () => {
  const SECRETS = [
    'SECRET_SERVER_MESSAGE',
    'SECRET_FIELD_NAME',
    'SECRET_QUERY_VALUE',
    'SECRET_RECEIVED_VALUE',
    'SECRET_STACK_TEXT',
  ]

  it('nothing the server says, or the query string, reaches an error or the console', async () => {
    const attempts: (() => Promise<unknown>)[] = []
    const client = createHttpClient({ token: TOKEN })
    const run = async (respond: () => Response | never) => {
      mockFetch(respond)
      return failure(
        client.getTransactions({
          accountId: 'SECRET_QUERY_VALUE',
          cursor: 'SECRET_QUERY_VALUE',
        }),
      )
    }
    attempts.push(
      () =>
        run(() =>
          jsonResponse(
            body('invalid_request', {
              message: 'SECRET_SERVER_MESSAGE',
              fields: ['SECRET_FIELD_NAME'],
            }),
            400,
          ),
        ),
      () =>
        run(() =>
          jsonResponse(
            body('service_unavailable', {
              reason: 'schema_out_of_date',
              message: 'SECRET_SERVER_MESSAGE',
              stack: 'SECRET_STACK_TEXT',
            }),
            503,
          ),
        ),
      () =>
        run(() => {
          throw new TypeError(
            'SECRET_SERVER_MESSAGE at /x?a=SECRET_QUERY_VALUE',
          )
        }),
      () =>
        run(() =>
          jsonResponse(
            {
              items: [{ id: 'SECRET_RECEIVED_VALUE', amount: 5 }],
              SECRET_FIELD_NAME: 'SECRET_RECEIVED_VALUE',
            },
            200,
          ),
        ),
    )
    const results: ApiError[] = []
    for (const attempt of attempts) results.push((await attempt()) as ApiError)
    const { logApiFailure } = await import('./log.ts')
    results.forEach((e, i) => logApiFailure(e, i + 1))

    const everything = JSON.stringify([
      results.map((e) => ({ ...e, message: e.message, stack: e.stack })),
      warn.mock.calls,
      error.mock.calls,
      other.map((spy) => spy.mock.calls),
    ])
    for (const secret of SECRETS) expect(everything).not.toContain(secret)
    expect(everything).not.toContain(TOKEN)
    expect(everything).not.toContain('Bearer')
    expect(everything).not.toContain('?')
    // The safe parts did come through, so the check above can fail.
    expect(everything).toContain('ref=9f3c01ab')
    expect(everything).toContain('reason=schema_out_of_date')
    expect(everything).toContain('kind=network')
    expect(everything).toContain('kind=invalid_response')
  })
})
