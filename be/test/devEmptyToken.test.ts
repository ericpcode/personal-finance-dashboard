/**
 * The development empty-token bypass through the real app, built the way
 * src/index.ts builds it: the flag comes from devEmptyTokenEnabled(env), where
 * env is loaded from an explicit set of variables. Both entry points are
 * covered: the unlock screen's check (GET /api/accounts with "Bearer " and
 * nothing after it) and a direct API call with no Authorization header at all.
 * A throwaway local Postgres and fake tokens; nothing else is touched.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { devEmptyTokenEnabled, loadEnv } from '../src/config/env.js'
import { createApp } from '../src/http/app.js'
import { createThrowawayDb } from './throwawayDb.js'

const TOKEN = 'fake-api-token-0123456789-abcdefghijklmnop'
let ctx: Awaited<ReturnType<typeof createThrowawayDb>>

beforeAll(async () => {
  ctx = await createThrowawayDb('devtoken')
})
afterAll(async () => {
  await ctx?.drop()
})

function appFor(vars: Record<string, string>) {
  const env = loadEnv({ API_TOKEN: TOKEN, ...vars })
  return createApp({
    db: ctx.db,
    apiToken: env.API_TOKEN,
    devEmptyToken: devEmptyTokenEnabled(env),
  })
}

/** The two ways to authenticate without a password. */
const NO_PASSWORD = [
  {
    name: 'the unlock screen (empty bearer)',
    send: (r: request.Test) => r.set('Authorization', 'Bearer '),
  },
  { name: 'a direct API call (no header)', send: (r: request.Test) => r },
]

const DEV = {
  NODE_ENV: 'development',
  HOST: '127.0.0.1',
  DEV_ALLOW_EMPTY_TOKEN: 'true',
}

describe('development with the opt-in', () => {
  for (const method of NO_PASSWORD) {
    it(`accepts ${method.name}`, async () => {
      const res = await method.send(request(appFor(DEV)).get('/api/accounts'))
      expect(res.status).toBe(200)
    })
  }

  it('still accepts the real token and rejects a wrong one', async () => {
    const app = appFor(DEV)
    expect(
      (
        await request(app)
          .get('/api/accounts')
          .set('Authorization', `Bearer ${TOKEN}`)
      ).status,
    ).toBe(200)
    expect(
      (
        await request(app)
          .get('/api/accounts')
          .set('Authorization', 'Bearer nope')
      ).status,
    ).toBe(401)
  })

  it('refuses a DNS-rebinding request (loopback peer, attacker Host)', async () => {
    for (const method of NO_PASSWORD) {
      const res = await method.send(
        request(appFor(DEV))
          .get('/api/accounts')
          .set('Host', 'attacker.example'),
      )
      expect(res.status, method.name).toBe(401)
    }
  })

  it('refuses a foreign Origin', async () => {
    for (const method of NO_PASSWORD) {
      const res = await method.send(
        request(appFor(DEV))
          .get('/api/accounts')
          .set('Origin', 'http://attacker.example'),
      )
      expect(res.status, method.name).toBe(401)
    }
  })

  it('accepts the Vite dev server origin', async () => {
    const res = await request(appFor(DEV))
      .get('/api/accounts')
      .set('Origin', 'http://localhost:5173')
    expect(res.status).toBe(200)
  })
})

describe('anything but development with the opt-in keeps the token required', () => {
  const cases: [string, Record<string, string>][] = [
    [
      'production, even with the variable set',
      { ...DEV, NODE_ENV: 'production' },
    ],
    ['test, even with the variable set', { ...DEV, NODE_ENV: 'test' }],
    [
      'development without the variable',
      { NODE_ENV: 'development', HOST: '127.0.0.1' },
    ],
    [
      'development with the variable false',
      { ...DEV, DEV_ALLOW_EMPTY_TOKEN: 'false' },
    ],
    ['development listening on 0.0.0.0', { ...DEV, HOST: '0.0.0.0' }],
    [
      'production listening on 0.0.0.0 (the container)',
      { ...DEV, NODE_ENV: 'production', HOST: '0.0.0.0' },
    ],
  ]
  for (const [label, vars] of cases) {
    for (const method of NO_PASSWORD) {
      it(`${label}: ${method.name} gets 401`, async () => {
        const res = await method.send(
          request(appFor(vars))
            .get('/api/accounts')
            .set('Host', 'localhost:3000'),
        )
        expect(res.status).toBe(401)
        expect(res.body.error.code).toBe('unauthorized')
      })
    }
    it(`${label}: the real token still works`, async () => {
      const res = await request(appFor(vars))
        .get('/api/accounts')
        .set('Authorization', `Bearer ${TOKEN}`)
      expect(res.status).toBe(200)
    })
  }
})

describe('wiring', () => {
  const read = (file: string) =>
    readFileSync(join(import.meta.dirname, '..', file), 'utf8')

  it('src/index.ts takes the flag from devEmptyTokenEnabled, and warns when it is on', () => {
    const index = read('src/index.ts')
    expect(index).toContain('devEmptyTokenEnabled(env)')
    expect(index).toMatch(/consoleLogger\(\s*'warn',\s*devBypassNoticeLine\(\)/)
  })

  it('production configuration is unchanged: a token is still required to start', async () => {
    const { requireApiTokenInProduction } = await import('../src/config/env.js')
    const env = loadEnv({
      ...DEV,
      NODE_ENV: 'production',
      API_TOKEN: undefined,
    })
    expect(() => requireApiTokenInProduction(env)).toThrow(/API_TOKEN/)
  })
})
