import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './errors.ts'
import { formatApiFailure, logApiFailure } from './log.ts'

function spies() {
  return {
    warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
    error: vi.spyOn(console, 'error').mockImplementation(() => {}),
    log: vi.spyOn(console, 'log').mockImplementation(() => {}),
    info: vi.spyOn(console, 'info').mockImplementation(() => {}),
  }
}
afterEach(() => vi.restoreAllMocks())

const unavailable = new ApiError('unavailable', {
  status: 503,
  code: 'service_unavailable',
  reason: 'schema_out_of_date',
  ref: '9f3c01ab',
  path: '/accounts',
})

describe('formatApiFailure', () => {
  it('writes kind, status, code, reason, ref, path and attempt', () => {
    expect(formatApiFailure(unavailable, 2)).toBe(
      '[api] request failed kind=unavailable status=503 code=service_unavailable reason=schema_out_of_date ref=9f3c01ab path=/accounts attempt=2',
    )
  })

  it('leaves out what an error does not have', () => {
    expect(
      formatApiFailure(new ApiError('network', { path: '/net-worth' }), 1),
    ).toBe('[api] request failed kind=network path=/net-worth attempt=1')
    expect(formatApiFailure(new ApiError('timeout'), 3)).toBe(
      '[api] request failed kind=timeout attempt=3',
    )
  })

  it('lists failing paths and issue codes for a bad response', () => {
    const error = new ApiError('invalid_response', {
      status: 200,
      path: '/net-worth',
      paths: ['net_worth', 'cash'],
      issueCodes: ['invalid_type', 'invalid_format'],
    })
    expect(formatApiFailure(error, 1)).toBe(
      '[api] request failed kind=invalid_response status=200 path=/net-worth attempt=1 paths=net_worth,cash issues=invalid_type,invalid_format',
    )
  })

  it('does not use the message of an error that is not ours', () => {
    const line = formatApiFailure(new TypeError('SECRET boom'), 1)
    expect(line).toBe('[api] request failed kind=unexpected attempt=1')
    expect(formatApiFailure('SECRET string', 1)).not.toContain('SECRET')
    expect(formatApiFailure(undefined, 1)).toContain('kind=unexpected')
  })

  it('clamps a nonsense attempt number', () => {
    for (const attempt of [0, -1, 1.5, NaN, 1000]) {
      expect(formatApiFailure(new ApiError('network'), attempt)).toContain(
        'attempt=1',
      )
    }
  })
})

describe('logApiFailure levels', () => {
  it.each([
    ['unauthorized', 401],
    ['bad_request', 400],
    ['not_found', 404],
  ] as const)('%s (%i) uses console.warn', (kind, status) => {
    const s = spies()
    logApiFailure(new ApiError(kind, { status, path: '/x' }), 1)
    expect(s.warn).toHaveBeenCalledOnce()
    expect(s.error).not.toHaveBeenCalled()
    expect(s.warn.mock.calls[0]?.[0]).toContain(`kind=${kind}`)
  })

  it('any other 4xx uses console.warn too', () => {
    const s = spies()
    logApiFailure(new ApiError('server', { status: 429 }), 1)
    expect(s.warn).toHaveBeenCalledOnce()
    expect(s.error).not.toHaveBeenCalled()
  })

  it.each([
    ['server', 500],
    ['unavailable', 503],
    ['network', undefined],
    ['timeout', undefined],
    ['invalid_response', 200],
  ] as const)('%s uses console.error', (kind, status) => {
    const s = spies()
    logApiFailure(new ApiError(kind, { status }), 1)
    expect(s.error).toHaveBeenCalledOnce()
    expect(s.warn).not.toHaveBeenCalled()
    expect(s.error.mock.calls[0]?.[0]).toContain(`kind=${kind}`)
  })

  it('an error that is not an ApiError uses console.error', () => {
    const s = spies()
    logApiFailure(new Error('SECRET'), 1)
    expect(s.error).toHaveBeenCalledOnce()
    expect(JSON.stringify(s.error.mock.calls)).not.toContain('SECRET')
  })

  it('writes exactly one string argument and uses no other console method', () => {
    const s = spies()
    logApiFailure(unavailable, 1)
    expect(s.error.mock.calls[0]).toHaveLength(1)
    expect(typeof s.error.mock.calls[0]?.[0]).toBe('string')
    expect(s.log).not.toHaveBeenCalled()
    expect(s.info).not.toHaveBeenCalled()
  })
})
