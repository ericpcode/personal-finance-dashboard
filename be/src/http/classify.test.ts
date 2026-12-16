import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { classifyError, sourceLocation } from './classify.js'

const CWD = process.cwd()
const inProject = (...parts: string[]) => join(CWD, ...parts)
const err = (props: Record<string, unknown>, message = 'x') =>
  Object.assign(new Error(message), props)

describe('classifyError: database causes become 503 with a fixed reason', () => {
  it.each([
    ['42703', 'schema_out_of_date'],
    ['42P01', 'schema_out_of_date'],
    ['42883', 'schema_out_of_date'],
    ['42704', 'schema_out_of_date'],
    ['3F000', 'schema_out_of_date'],
    ['08000', 'database_unavailable'],
    ['08006', 'database_unavailable'],
    ['08P01', 'database_unavailable'],
    ['57P01', 'database_unavailable'],
    ['57P02', 'database_unavailable'],
    ['57P03', 'database_unavailable'],
    ['53300', 'database_unavailable'],
    ['3D000', 'database_unavailable'],
    ['28P01', 'database_unavailable'],
    ['28000', 'database_unavailable'],
    ['57014', 'query_timeout'],
  ])('SQLSTATE %s -> %s', (sqlstate, reason) => {
    expect(classifyError(err({ code: sqlstate }))).toMatchObject({
      code: 'service_unavailable',
      reason,
      sqlstate,
    })
  })

  it.each([
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'ENOTFOUND',
    'EPIPE',
    'EAI_AGAIN',
    'EHOSTUNREACH',
  ])(
    'network code %s -> database_unavailable, and is not read as a SQLSTATE',
    (c) => {
      const result = classifyError(err({ code: c }))
      expect(result).toMatchObject({
        code: 'service_unavailable',
        reason: 'database_unavailable',
      })
      expect(result.sqlstate).toBeUndefined()
    },
  )

  it('recognizes driver errors that have no code, by their text (which is never output)', () => {
    for (const message of [
      'Connection terminated unexpectedly',
      'timeout exceeded when trying to connect',
      'Client has encountered a connection error and is not queryable',
    ]) {
      expect(classifyError(new Error(message))).toMatchObject({
        code: 'service_unavailable',
        reason: 'database_unavailable',
      })
    }
  })
})

describe('classifyError: everything else', () => {
  it.each(['23505', '23503', '22P02', '40001', 'P0001', 'XX000'])(
    'SQLSTATE %s is a 500 with no reason, and the code is kept for the log',
    (sqlstate) => {
      const result = classifyError(err({ code: sqlstate }))
      expect(result.code).toBe('internal_error')
      expect(result.reason).toBeUndefined()
      expect(result.sqlstate).toBe(sqlstate)
    },
  )

  it('an ordinary bug is a 500 that keeps only the class name', () => {
    const result = classifyError(new TypeError('cannot read secret'))
    expect(result).toMatchObject({
      code: 'internal_error',
      errorName: 'TypeError',
    })
    expect(result.reason).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain('secret')
  })

  it.each([undefined, null, 'a string', 42, {}, []])(
    'a thrown %j is a plain 500',
    (value) => {
      expect(classifyError(value)).toEqual({ code: 'internal_error' })
    },
  )

  it('a rejection the framework made itself (a 4xx) stays a 400', () => {
    for (const status of [400, 414, 431]) {
      expect(classifyError(err({ status }))).toMatchObject({
        code: 'invalid_request',
        detail: 'framework_rejected',
      })
    }
    expect(classifyError(err({ statusCode: 400 })).code).toBe('invalid_request')
    expect(classifyError(err({ status: 500 })).code).toBe('internal_error')
  })

  it('reason only ever appears on a 503', () => {
    const samples = [
      err({ code: '42703' }),
      err({ code: '23505' }),
      err({ code: 'ECONNREFUSED' }),
      new TypeError('x'),
      err({ status: 400 }),
    ]
    for (const sample of samples) {
      const result = classifyError(sample)
      if (result.reason) expect(result.code).toBe('service_unavailable')
    }
  })
})

describe('classifyError: values from the error are checked before use', () => {
  it('ignores a code that is not a SQLSTATE', () => {
    for (const code of [
      'abc',
      'XX000\nlevel=error',
      'a'.repeat(200),
      '',
      '4270',
    ]) {
      expect(classifyError(err({ code })).sqlstate).toBeUndefined()
    }
  })

  it('ignores a class name that does not look like one', () => {
    for (const name of [
      'error', // what the pg driver sets
      'Error\nlevel=error',
      'SECRET_NAME',
      'A'.repeat(80),
      'x y',
    ]) {
      expect(classifyError(err({ name })).errorName).toBeUndefined()
    }
  })

  it('never reads a reason or status from the error itself', () => {
    const result = classifyError(
      err({ reason: 'schema_out_of_date', code: '23505' }),
    )
    expect(result.reason).toBeUndefined()
  })
})

describe('classifyError: wrapped errors (Drizzle puts the driver error in cause)', () => {
  const wrapped = (inner: unknown) =>
    Object.assign(new Error('Failed query: select ... params: SECRET'), {
      cause: inner,
    })

  it('finds the SQLSTATE on the cause', () => {
    expect(classifyError(wrapped(err({ code: '42703' })))).toMatchObject({
      code: 'service_unavailable',
      reason: 'schema_out_of_date',
      sqlstate: '42703',
    })
    expect(classifyError(wrapped(err({ code: '23505' })))).toMatchObject({
      code: 'internal_error',
      sqlstate: '23505',
    })
  })

  it('finds a network code or a driver message on the cause', () => {
    expect(classifyError(wrapped(err({ code: 'ECONNREFUSED' })))).toMatchObject(
      {
        reason: 'database_unavailable',
      },
    )
    expect(
      classifyError(wrapped(new Error('Connection terminated unexpectedly'))),
    ).toMatchObject({ reason: 'database_unavailable' })
  })

  it('follows a deeper chain but not forever, and survives a loop', () => {
    expect(classifyError(wrapped(wrapped(err({ code: '57014' })))).reason).toBe(
      'query_timeout',
    )
    const loop: Record<string, unknown> = new Error('x') as never
    loop.cause = loop
    expect(classifyError(loop).code).toBe('internal_error')
    let deep: unknown = err({ code: '42703' })
    for (let i = 0; i < 10; i++) deep = wrapped(deep)
    expect(classifyError(deep).code).toBe('internal_error')
  })

  it('never outputs the wrapper text', () => {
    const out = JSON.stringify(classifyError(wrapped(err({ code: '42703' }))))
    expect(out).not.toMatch(/SECRET|Failed query/)
  })
})

describe('sourceLocation', () => {
  const stackOf = (...frames: string[]) =>
    ['Error: message with SECRET', ...frames.map((f) => `    at ${f}`)].join(
      '\n',
    )

  it('returns the first frame inside the project, relative, with the line only', () => {
    const file = inProject('src', 'routes', 'accounts.ts')
    expect(sourceLocation(stackOf(`handler (${file}:42:13)`))).toBe(
      'src/routes/accounts.ts:42',
    )
  })

  it('reads bare frames, async frames, and file:// URLs', () => {
    const file = inProject('src', 'db', 'queries', 'accounts.ts')
    expect(sourceLocation(stackOf(`${file}:7:1`))).toBe(
      'src/db/queries/accounts.ts:7',
    )
    expect(sourceLocation(stackOf(`async listAccounts (${file}:9:3)`))).toBe(
      'src/db/queries/accounts.ts:9',
    )
    expect(sourceLocation(stackOf(`${pathToFileURL(file).href}:11:5`))).toBe(
      'src/db/queries/accounts.ts:11',
    )
  })

  it('skips node_modules, Node itself, and anything outside the project', () => {
    const mine = inProject('dist', 'routes', 'accounts.js')
    const stack = stackOf(
      `query (${inProject('node_modules', 'pg', 'lib', 'client.js')}:5:5)`,
      'process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
      'elsewhere (/home/SECRET_USER/other/app.ts:1:1)',
      'elsewhere (C:\\Users\\SECRET_USER\\other\\app.ts:1:1)',
      `handler (${mine}:30:7)`,
    )
    expect(sourceLocation(stack)).toBe('dist/routes/accounts.js:30')
  })

  it('is undefined when no frame is inside the project', () => {
    expect(
      sourceLocation(
        stackOf(
          `query (${inProject('node_modules', 'pg', 'lib', 'client.js')}:5:5)`,
          '<anonymous>',
        ),
      ),
    ).toBeUndefined()
    expect(sourceLocation(undefined)).toBeUndefined()
    expect(sourceLocation(42)).toBeUndefined()
    expect(sourceLocation('')).toBeUndefined()
  })

  it('skips a frame whose path has unusual characters', () => {
    const odd = inProject('src', 'has space', 'x.ts')
    expect(sourceLocation(stackOf(`f (${odd}:1:1)`))).toBeUndefined()
  })

  it('never returns an absolute path', () => {
    const file = inProject('src', 'routes', 'accounts.ts')
    const result = sourceLocation(stackOf(`handler (${file}:42:13)`)) ?? ''
    expect(result).not.toContain(CWD)
    expect(result).not.toMatch(/^[A-Za-z]:|^\//)
  })

  it('a message that looks like a frame is only used if it is inside the project', () => {
    const stack = `Error: boom\n    at /home/SECRET_USER/app/src/x.ts:1:1`
    expect(sourceLocation(stack)).toBeUndefined()
  })
})
