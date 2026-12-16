import { describe, expect, it } from 'vitest'
import {
  ApiError,
  ERROR_CODES,
  ERROR_REASONS,
  isPermanent,
  kindForStatus,
  parseErrorBody,
} from './errors.ts'

describe('kindForStatus', () => {
  it.each([
    [400, 'bad_request'],
    [401, 'unauthorized'],
    [404, 'not_found'],
    [500, 'server'],
    [503, 'unavailable'],
    [502, 'server'],
    [429, 'server'],
    [403, 'server'],
  ] as const)('%i -> %s', (status, kind) => {
    expect(kindForStatus(status)).toBe(kind)
  })
})

describe('parseErrorBody', () => {
  it('keeps only code, reason and ref, never message or fields', () => {
    const parsed = parseErrorBody({
      error: {
        status: 503,
        code: 'service_unavailable',
        reason: 'schema_out_of_date',
        message: 'SECRET message',
        ref: '9f3c01ab',
        fields: ['SECRET_field'],
      },
    })
    expect(parsed).toEqual({
      code: 'service_unavailable',
      reason: 'schema_out_of_date',
      ref: '9f3c01ab',
    })
    expect(JSON.stringify(parsed)).not.toContain('SECRET')
  })

  it.each([
    undefined,
    null,
    'text',
    42,
    [],
    {},
    { error: null },
    { error: 'x' },
  ])('ignores a body that is %j', (body) => {
    expect(parseErrorBody(body)).toEqual({})
  })

  it('drops values of the wrong type', () => {
    expect(
      parseErrorBody({ error: { code: 5, reason: {}, ref: ['a'] } }),
    ).toEqual({ code: undefined, reason: undefined, ref: undefined })
  })
})

describe('ApiError', () => {
  it('has a fixed message per kind that never contains server text', () => {
    const error = new ApiError('server', {
      status: 500,
      ref: '0123abcd',
      path: '/x',
    })
    expect(error.message).toBe('The server had a problem.')
    expect(new ApiError('timeout').message).toBe(
      'The server took too long to respond.',
    )
    expect(new ApiError('network').message).toBe('Could not reach the server.')
  })

  it('keeps a code and reason only from the closed lists', () => {
    for (const code of ERROR_CODES) {
      expect(new ApiError('server', { code }).code).toBe(code)
    }
    expect(new ApiError('server', { code: 'SECRET_code' }).code).toBeUndefined()
    for (const reason of ERROR_REASONS) {
      const error = new ApiError('unavailable', {
        status: 503,
        code: 'service_unavailable',
        reason,
      })
      expect(error.reason).toBe(reason)
    }
    expect(
      new ApiError('unavailable', {
        code: 'service_unavailable',
        reason: 'SECRET_reason',
      }).reason,
    ).toBeUndefined()
  })

  it('ignores a code that does not go with the HTTP status', () => {
    const error = new ApiError('server', {
      status: 500,
      code: 'service_unavailable',
      reason: 'schema_out_of_date',
    })
    expect(error.code).toBeUndefined()
    expect(error.reason).toBeUndefined()
  })

  it('ignores a reason on anything but service_unavailable', () => {
    const error = new ApiError('server', {
      status: 500,
      code: 'internal_error',
      reason: 'schema_out_of_date',
    })
    expect(error.code).toBe('internal_error')
    expect(error.reason).toBeUndefined()
  })

  it('keeps a ref only if it is exactly 8 lowercase hex characters', () => {
    expect(new ApiError('server', { ref: '9f3c01ab' }).ref).toBe('9f3c01ab')
    for (const ref of [
      '9F3C01AB',
      '9f3c01a',
      '9f3c01abc',
      '9f3c01ab\n',
      '<b>hi</b>',
      'SECRET_ref',
      '',
      ' 9f3c01ab',
    ]) {
      expect(new ApiError('server', { ref }).ref).toBeUndefined()
    }
  })

  it('keeps a path without any query string or fragment', () => {
    expect(new ApiError('server', { path: '/net-worth/history' }).path).toBe(
      '/net-worth/history',
    )
    expect(
      new ApiError('server', { path: '/accounts?token=SECRET#frag' }).path,
    ).toBe('/accounts')
    for (const path of [
      'https://evil.test/x',
      '/has space',
      'no-slash',
      '/a\nb',
    ]) {
      expect(new ApiError('server', { path }).path).toBeUndefined()
    }
  })

  it('keeps only safe failing paths and Zod issue codes, capped', () => {
    const error = new ApiError('invalid_response', {
      paths: [
        'net_worth',
        'items.0.amount',
        'SECRET value!',
        '',
        'a'.repeat(200),
      ],
      issueCodes: ['invalid_type', 'too_small', 'Has Spaces', 'SECRET: 5'],
    })
    expect(error.paths).toEqual(['net_worth', 'items.0.amount'])
    expect(error.issueCodes).toEqual(['invalid_type', 'too_small'])
    const many = new ApiError('invalid_response', {
      paths: Array.from({ length: 50 }, (_, i) => `field${i}`),
    })
    expect(many.paths).toHaveLength(10)
  })

  it('ignores a status that is not an HTTP status', () => {
    for (const status of [0, 99, 600, 1.5, NaN]) {
      expect(new ApiError('server', { status }).status).toBeUndefined()
    }
    expect(new ApiError('server', { status: 502 }).status).toBe(502)
  })
})

describe('isPermanent', () => {
  it('is true for failures that trying again cannot fix', () => {
    for (const kind of [
      'unauthorized',
      'bad_request',
      'not_found',
      'invalid_response',
    ] as const) {
      expect(isPermanent(new ApiError(kind))).toBe(true)
    }
    expect(
      isPermanent(
        new ApiError('unavailable', {
          status: 503,
          code: 'service_unavailable',
          reason: 'schema_out_of_date',
        }),
      ),
    ).toBe(true)
  })

  it('is false for failures that can clear up by themselves', () => {
    for (const kind of ['server', 'network', 'timeout'] as const) {
      expect(isPermanent(new ApiError(kind))).toBe(false)
    }
    for (const reason of ['database_unavailable', 'query_timeout'] as const) {
      expect(
        isPermanent(
          new ApiError('unavailable', {
            status: 503,
            code: 'service_unavailable',
            reason,
          }),
        ),
      ).toBe(false)
    }
    expect(isPermanent(new ApiError('unavailable', { status: 503 }))).toBe(
      false,
    )
  })
})
