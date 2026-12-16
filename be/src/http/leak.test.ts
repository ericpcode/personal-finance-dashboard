/**
 * The leak test: failures carrying obviously fake secrets go through the real
 * app, and none of them may appear in a response body, a response header, or
 * anything written to the console. Every log line must also match one strict
 * format, so a new field cannot slip in unnoticed.
 */
import { join } from 'node:path'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { ERROR_CATALOG } from './errorCatalog.js'

const CWD = process.cwd()
const TOKEN = 'fake-api-token-0123456789-abcdefghijklmnop'
const UUID = '00000000-0000-4000-8000-5ec12e700001'

const S = {
  msg: 'SECRET_MSG_ONE',
  sql: 'SECRET_SQL_TWO',
  param: 'SECRET_PARAM_THREE',
  row: 'SECRET_ROW_FOUR',
  query: 'SECRET_QUERY_FIVE',
  bearer: 'SECRET_BEARER_SIX',
  clientRef: 'SECRET_CLIENTREF_SEVEN',
  cookie: 'SECRET_COOKIE_EIGHT',
  path: 'SECRET_PATH_NINE',
  header: 'SECRET_HEADER_TEN',
  abs: 'SECRET_ABSDIR_ELEVEN',
  body: 'SECRET_BODY_TWELVE',
  thrown: 'SECRET_THROWN_THIRTEEN',
}

/** A Postgres-style error stuffed with everything that must never come out. */
function leakyPgError(code: string) {
  const mine = join(CWD, 'src', 'db', 'queries', 'accounts.ts')
  return Object.assign(new Error(`${S.msg} ${S.sql}`), {
    code,
    name: 'error',
    detail: `Key (name)=(${S.row}) already exists.`,
    hint: `hint ${S.msg}`,
    where: `PL/pgSQL function ${S.sql}`,
    query: `SELECT * FROM ${S.sql} WHERE a = '${S.param}'`,
    parameters: [S.param, S.row],
    schema: S.abs,
    table: `${S.sql}_table`,
    column: `${S.sql}_column`,
    constraint: `${S.sql}_constraint`,
    file: `/home/${S.abs}/postgres.c`,
    routine: S.sql,
    stack: [
      `error: ${S.msg} ${S.sql}`,
      `    at Parser.parse (/home/${S.abs}/node_modules/pg-protocol/dist/parser.js:10:5)`,
      `    at handler (C:\\Users\\${S.abs}\\app\\src\\routes\\accounts.ts:3:3)`,
      `    at listAccounts (${mine}:31:9)`,
      `    at query (${join(CWD, 'node_modules', 'pg', 'lib', 'client.js')}:5:5)`,
    ].join('\n'),
  })
}

const FAILURES: [string, () => unknown][] = [
  ['schema out of date', () => leakyPgError('42703')],
  ['database down', () => leakyPgError('08006')],
  ['timeout', () => leakyPgError('57014')],
  ['constraint', () => leakyPgError('23505')],
  ['refused connection', () => Object.assign(leakyPgError('ECONNREFUSED'), {})],
  ['plain bug', () => new TypeError(`${S.msg} ${S.param}`)],
  ['thrown string', () => `${S.thrown} ${S.sql}`],
  ['thrown object', () => ({ message: S.msg, toString: () => S.thrown })],
]

const LINE =
  /^level=(info|warn|error) time=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z method=(GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE|OTHER) route=(-|\/[A-Za-z0-9_/-]*) status=\d{3}( code=[a-z_]+)?( reason=[a-z_]+)?( detail=[a-z_]+)? ref=[0-9a-f]{8} ms=\d+( aborted=yes)?( sqlstate=[0-9A-Z]{5})?( error=[A-Z][A-Za-z0-9]*)?( at=[A-Za-z0-9_./-]+:\d+)?( hint="[A-Za-z0-9 .:_-]+")?$/

const BODY_KEYS = new Set([
  'status',
  'code',
  'reason',
  'message',
  'ref',
  'fields',
])
const ABSOLUTE_PATH = /[A-Za-z]:\\|\\Users\\|\/home\/|\/Users\/|node_modules/

let output: string[]
beforeEach(() => {
  output = []
  for (const method of [
    'log',
    'info',
    'warn',
    'error',
    'debug',
    'trace',
  ] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push(args.map(String).join(' '))
    })
  }
})
afterEach(() => vi.restoreAllMocks())

function appThatFails(error: unknown, apiToken?: string) {
  return createApp({
    db: { execute: () => Promise.reject(error) } as never,
    apiToken,
  })
}

/** Everything one response made visible to a caller. */
const visible = (res: request.Response) =>
  [res.text, JSON.stringify(res.headers)].join('\n')

function expectNoLeaks(texts: string[]) {
  for (const text of texts) {
    expect(text).not.toMatch(/SECRET/i)
    expect(text).not.toContain(CWD)
    expect(text).not.toContain(UUID)
    expect(text).not.toMatch(ABSOLUTE_PATH)
    expect(text).not.toContain('parser.js')
    expect(text).not.toContain(TOKEN)
  }
}

const LEAKY_HEADERS = {
  Authorization: `Bearer ${TOKEN}`,
  'X-Request-Id': S.clientRef,
  Cookie: `session=${S.cookie}`,
  'X-Custom': S.header,
  Referer: `https://example.test/${S.header}`,
  'User-Agent': `agent/${S.header}`,
}

describe('server failures never leak what the error carried', () => {
  it.each(FAILURES)('%s', async (_name, make) => {
    const app = appThatFails(make(), TOKEN)
    const res = await request(app)
      .get(`/api/transactions?account_id=${UUID}&limit=5&from=2026-01-01`)
      .set(LEAKY_HEADERS)

    expect([500, 503]).toContain(res.status)
    // The body has only catalog fields, with fixed text.
    expect(Object.keys(res.body.error).every((k) => BODY_KEYS.has(k))).toBe(
      true,
    )
    expect(res.body.error.message).toBe(
      res.status === 503
        ? ERROR_CATALOG.service_unavailable.message
        : ERROR_CATALOG.internal_error.message,
    )
    expect(res.body.error.fields).toBeUndefined()
    expectNoLeaks([visible(res), ...output])
    // A line was written for this request, and it fits the strict format.
    expect(output).toHaveLength(1)
    expect(output[0]).toMatch(LINE)
  })

  it('still lets the safe parts through: SQLSTATE, class, and project-relative source', async () => {
    const res = await request(appThatFails(leakyPgError('23505')))
      .get('/api/accounts')
      .set(LEAKY_HEADERS)
    expect(res.status).toBe(500)
    expect(output[0]).toContain('sqlstate=23505')
    expect(output[0]).toContain('at=src/db/queries/accounts.ts:31')
    expectNoLeaks([visible(res), ...output])
  })
})

describe('caller mistakes never echo what the caller sent', () => {
  it('400: names the parameters, not their values', async () => {
    const app = appThatFails(leakyPgError('42703'), TOKEN)
    const res = await request(app)
      .get(
        `/api/transactions?limit=${S.query}&account_id=${S.param}&from=${S.row}`,
      )
      .set(LEAKY_HEADERS)
    expect(res.status).toBe(400)
    expect(res.body.error.fields).toEqual(['limit', 'from', 'account_id'])
    expectNoLeaks([visible(res), ...output])
    expect(output[0]).toMatch(LINE)
  })

  it('401: the wrong token and the secrets around it stay out', async () => {
    const app = appThatFails(leakyPgError('42703'), TOKEN)
    const wrong = await request(app)
      .get(`/api/accounts?x=${S.query}`)
      .set({ ...LEAKY_HEADERS, Authorization: `Bearer ${S.bearer}` })
    const none = await request(app)
      .get(`/api/accounts?x=${S.query}`)
      .set({ 'X-Custom': S.header, Cookie: `s=${S.cookie}` })
    expect(wrong.status).toBe(401)
    expect(none.status).toBe(401)
    expectNoLeaks([visible(wrong), visible(none), ...output])
    expect(output).toHaveLength(2)
    expect(output[0]).toContain('detail=token_mismatch')
    expect(output[1]).toContain('detail=token_missing')
    for (const line of output) expect(line).toMatch(LINE)
  })

  it('404: the path the caller typed is not echoed or logged', async () => {
    const app = appThatFails(leakyPgError('42703'), TOKEN)
    const inApi = await request(app)
      .get(`/api/${S.path}/deeper?token=${S.query}`)
      .set(LEAKY_HEADERS)
    const outside = await request(app)
      .get(`/${S.path}?x=${S.query}`)
      .set(LEAKY_HEADERS)
    const post = await request(app)
      .post('/api/accounts')
      .set(LEAKY_HEADERS)
      .send({ secret: S.body })
    for (const res of [inApi, outside, post]) expect(res.status).toBe(404)
    expectNoLeaks([visible(inApi), visible(outside), visible(post), ...output])
    expect(output).toHaveLength(3)
    for (const line of output) {
      expect(line).toMatch(LINE)
      expect(line).toContain('route=-')
    }
  })
})

describe('successful requests', () => {
  it('log the route pattern only, even when the response carries row data', async () => {
    const app = createApp({
      db: {
        execute: () =>
          Promise.resolve({ rows: [{ id: UUID, name: S.row, last4: '1234' }] }),
      } as never,
      apiToken: TOKEN,
    })
    const res = await request(app)
      .get(`/api/accounts?include_inactive=true&unused=${S.query}`)
      .set(LEAKY_HEADERS)
    // The unknown parameter makes this a 400 (strict validation); retry valid.
    expect(res.status).toBe(400)
    const ok = await request(app)
      .get('/api/accounts?include_inactive=true')
      .set(LEAKY_HEADERS)
    expect(ok.status).toBe(200)
    // The body is the caller's own data; the log and headers must not hold it.
    expectNoLeaks([JSON.stringify(ok.headers), ...output])
    expect(output).toHaveLength(2)
    for (const line of output) expect(line).toMatch(LINE)
    expect(output[1]).toContain('route=/api/accounts')
    expect(output[1]).not.toContain('include_inactive')
  })
})

describe('the strict line format itself', () => {
  it('rejects a line with anything extra, so the check above can fail', () => {
    const good =
      'level=error time=2026-06-15T16:00:00.000Z method=GET route=/api/accounts status=503 code=service_unavailable reason=schema_out_of_date ref=0123abcd ms=4 sqlstate=42703 hint="run npm run db:migrate"'
    expect(good).toMatch(LINE)
    for (const bad of [
      `${good} message=boom`,
      `${good} query=SELECT`,
      good.replace('route=/api/accounts', 'route=/api/accounts?x=1'),
      good.replace('ref=0123abcd', 'ref=SECRET'),
      // The time must be exactly ISO 8601 UTC with milliseconds and a Z.
      good.replace('time=2026-06-15T16:00:00.000Z', 'time=SECRET'),
      good.replace('time=2026-06-15T16:00:00.000Z', 'time=2026-06-15'),
      good.replace(
        'time=2026-06-15T16:00:00.000Z',
        'time=2026-06-15T16:00:00Z',
      ),
      good.replace(
        'time=2026-06-15T16:00:00.000Z',
        'time=2026-06-15T12:00:00.000-04:00',
      ),
      good.replace('time=2026-06-15T16:00:00.000Z ', ''),
      good.replace('method=GET', 'method=SECRETVERB'),
      `${good} at=/home/x/src/a.ts:1`,
    ]) {
      expect(bad).not.toMatch(LINE)
    }
  })
})
