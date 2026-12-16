import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest'
import { ApiError } from './errors.ts'
import { createQueryClient } from './queryClient.ts'

let warn: MockInstance<typeof console.warn>
let error: MockInstance<typeof console.error>
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  error = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

const unavailable = (reason: string) =>
  new ApiError('unavailable', {
    status: 503,
    code: 'service_unavailable',
    reason,
    ref: '9f3c01ab',
    path: '/accounts',
  })

/** Run one query that always fails with `thrown`; returns how many times it ran. */
async function run(thrown: unknown, options?: { retry?: boolean }) {
  const client = createQueryClient(options)
  const queryFn = vi.fn(() => Promise.reject(thrown))
  await client
    .fetchQuery({ queryKey: ['t'], queryFn, retryDelay: 0 })
    .catch(() => undefined)
  client.clear()
  return queryFn.mock.calls.length
}

describe('retries', () => {
  it.each([
    ['unauthorized', new ApiError('unauthorized', { status: 401 })],
    ['bad_request', new ApiError('bad_request', { status: 400 })],
    ['not_found', new ApiError('not_found', { status: 404 })],
    ['invalid_response', new ApiError('invalid_response')],
    ['a database that needs migrating', unavailable('schema_out_of_date')],
  ])('does not retry %s', async (_name, thrown) => {
    expect(await run(thrown)).toBe(1)
  })

  it.each([
    ['a server error', new ApiError('server', { status: 500 })],
    ['a network failure', new ApiError('network')],
    ['a timeout', new ApiError('timeout')],
    ['an unreachable database', unavailable('database_unavailable')],
    ['a slow query', unavailable('query_timeout')],
    ['a 503 with no reason', new ApiError('unavailable', { status: 503 })],
  ])('retries %s twice (three attempts)', async (_name, thrown) => {
    expect(await run(thrown)).toBe(3)
  })

  it('does not retry anything when retries are off', async () => {
    expect(await run(new ApiError('network'), { retry: false })).toBe(1)
  })
})

describe('logging each attempt', () => {
  it('logs every failed attempt with its number, counting from 1', async () => {
    await run(unavailable('database_unavailable'))
    const lines = error.mock.calls.map((c) => String(c[0]))
    expect(lines).toHaveLength(3)
    lines.forEach((line, i) => {
      expect(line).toContain(`attempt=${i + 1}`)
      expect(line).toContain('reason=database_unavailable ref=9f3c01ab')
    })
  })

  it('logs a failure that is not retried once, as attempt 1', async () => {
    await run(unavailable('schema_out_of_date'))
    expect(error).toHaveBeenCalledOnce()
    expect(String(error.mock.calls[0]?.[0])).toContain('attempt=1')
  })

  it('uses warn for a 4xx and error for the rest', async () => {
    await run(new ApiError('bad_request', { status: 400 }))
    expect(warn).toHaveBeenCalledOnce()
    expect(error).not.toHaveBeenCalled()
    await run(new ApiError('timeout'), { retry: false })
    expect(error).toHaveBeenCalledOnce()
  })

  it('logs even when retries are off', async () => {
    await run(new ApiError('network'), { retry: false })
    expect(error).toHaveBeenCalledOnce()
  })

  it('leaves a 401 to the HTTP client, so it is not logged twice', async () => {
    await run(new ApiError('unauthorized', { status: 401 }))
    expect(warn).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('logs a bug in our own code without its message', async () => {
    await run(new TypeError('SECRET bug text'))
    expect(JSON.stringify([error.mock.calls, warn.mock.calls])).not.toContain(
      'SECRET',
    )
    expect(String(error.mock.calls[0]?.[0])).toContain('kind=unexpected')
  })
})
