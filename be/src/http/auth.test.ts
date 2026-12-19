import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { bearerAuth, devBypassNoticeLine } from './auth.js'
import { ApiError, errorHandler } from './errors.js'

const TOKEN = 'fake-api-token-0123456789-abcdefghijklmnop'

function app(token: string | undefined, devEmptyToken = false) {
  const a = express()
  a.use(bearerAuth(token, { devEmptyToken }))
  a.get('/x', (_req, res) => {
    res.json({ ok: true })
  })
  a.use(errorHandler)
  return a
}

describe('bearerAuth', () => {
  it('lets everything through when no token is configured', async () => {
    expect((await request(app(undefined)).get('/x')).status).toBe(200)
  })

  it('accepts the right token', async () => {
    const res = await request(app(TOKEN))
      .get('/x')
      .set('Authorization', `Bearer ${TOKEN}`)
    expect(res.status).toBe(200)
  })

  it('rejects missing, wrong, short, long, and differently-schemed tokens', async () => {
    const server = app(TOKEN)
    const headers: (string | undefined)[] = [
      undefined,
      '',
      'Bearer',
      'Bearer ',
      `Bearer ${TOKEN}x`,
      `Bearer ${TOKEN.slice(0, -1)}`,
      `Bearer ${'a'.repeat(5000)}`,
      `Basic ${TOKEN}`,
      `bearer ${TOKEN}`,
      TOKEN,
    ]
    for (const header of headers) {
      const req = request(server).get('/x')
      if (header !== undefined) req.set('Authorization', header)
      const res = await req
      expect(res.status, String(header)).toBe(401)
      expect(res.body).toEqual({
        error: {
          status: 401,
          code: 'unauthorized',
          message: 'Authentication is required.',
          ref: expect.stringMatching(/^[0-9a-f]{8}$/),
        },
      })
      expect(res.headers['www-authenticate']).toBe('Bearer')
      // The token is never echoed back.
      expect(JSON.stringify(res.body)).not.toContain(TOKEN)
    }
  })
})

/**
 * The development bypass. supertest connects from loopback, so these requests
 * have a loopback peer; the Host and Origin headers are what the tests vary.
 */
describe('bearerAuth: the development empty-token bypass', () => {
  const dev = () => app(TOKEN, true)
  const get = (server = dev()) => request(server).get('/x')

  it('lets a request with no token through (header absent, empty, or bare "Bearer")', async () => {
    expect((await get()).status).toBe(200)
    for (const header of ['', 'Bearer', 'Bearer ']) {
      const res = await get().set('Authorization', header)
      expect(res.status, JSON.stringify(header)).toBe(200)
    }
  })

  it('still accepts the right token and still rejects a wrong or odd one', async () => {
    expect((await get().set('Authorization', `Bearer ${TOKEN}`)).status).toBe(
      200,
    )
    for (const header of [
      `Bearer ${TOKEN}x`,
      'Bearer wrong',
      `Basic ${TOKEN}`,
      `bearer ${TOKEN}`,
      TOKEN,
      `Bearer ${'a'.repeat(5000)}`,
    ]) {
      const res = await get().set('Authorization', header)
      expect(res.status, header.slice(0, 20)).toBe(401)
    }
  })

  it('accepts a local Host, with or without a port', async () => {
    for (const host of [
      'localhost',
      'localhost:5173',
      'LOCALHOST:3000',
      '127.0.0.1',
      '127.0.0.1:3000',
      '[::1]',
      '[::1]:3000',
    ]) {
      expect((await get().set('Host', host)).status, host).toBe(200)
    }
  })

  it('refuses a foreign Host even though the connection is from loopback (DNS rebinding)', async () => {
    for (const host of [
      'attacker.example',
      'attacker.example:3000',
      'localhost.attacker.example',
      '127.0.0.1.attacker.example',
      'localhost@attacker.example',
      '0.0.0.0:3000',
      '192.168.1.5:3000',
    ]) {
      const res = await get().set('Host', host)
      expect(res.status, host).toBe(401)
      expect(res.body.error.code).toBe('unauthorized')
    }
  })

  it('accepts a local Origin (so the Vite dev server works) or none', async () => {
    for (const origin of [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://[::1]:5173',
      'https://localhost',
      'http://localhost',
    ]) {
      expect((await get().set('Origin', origin)).status, origin).toBe(200)
    }
  })

  it('refuses a foreign or odd Origin', async () => {
    for (const origin of [
      'http://attacker.example',
      'https://attacker.example:5173',
      'http://localhost.attacker.example',
      'http://127.0.0.1.attacker.example',
      'null',
      'ftp://localhost',
      'file://localhost/x',
      'localhost',
      'not a url',
    ]) {
      const res = await get().set('Origin', origin)
      expect(res.status, origin).toBe(401)
    }
  })

  it('a foreign Origin does not stop a request that has the right token', async () => {
    const res = await get()
      .set('Origin', 'http://attacker.example')
      .set('Authorization', `Bearer ${TOKEN}`)
    expect(res.status).toBe(200)
  })

  it('is off by default and when the option is false, whatever the request looks like', async () => {
    for (const server of [app(TOKEN), app(TOKEN, false)]) {
      for (const header of [undefined, '', 'Bearer', 'Bearer ']) {
        const req = request(server).get('/x').set('Host', 'localhost:3000')
        if (header !== undefined) req.set('Authorization', header)
        expect((await req).status, String(header)).toBe(401)
      }
    }
  })

  it('does not echo anything extra in the refusal', async () => {
    const res = await get().set('Host', 'attacker.example')
    expect(res.body).toEqual({
      error: {
        status: 401,
        code: 'unauthorized',
        message: 'Authentication is required.',
        ref: expect.stringMatching(/^[0-9a-f]{8}$/),
      },
    })
    expect(res.headers['www-authenticate']).toBe('Bearer')
  })
})

describe('bearerAuth: the peer address', () => {
  // Called directly, so the connection's address can be anything.
  function call(
    peer: string | undefined,
    headers: Record<string, string> = {},
  ) {
    const mw = bearerAuth(TOKEN, { devEmptyToken: true })
    let outcome: unknown = 'not called'
    mw(
      {
        headers: { host: 'localhost:3000', ...headers },
        socket: { remoteAddress: peer },
      } as never,
      { set: () => undefined } as never,
      (error?: unknown) => {
        outcome = error ?? 'allowed'
      },
    )
    return outcome
  }

  it('allows IPv4, IPv6 and IPv4-mapped loopback peers', () => {
    for (const peer of ['127.0.0.1', '127.9.9.9', '::1', '::ffff:127.0.0.1']) {
      expect(call(peer), peer).toBe('allowed')
    }
  })

  it('refuses any other peer, or an unknown one, and says why in the log detail only', () => {
    for (const peer of [
      '203.0.113.9',
      '192.168.1.20',
      '10.0.0.5',
      '::ffff:10.0.0.5',
      '2001:db8::1',
      '0.0.0.0',
      '',
      undefined,
    ]) {
      const outcome = call(peer)
      expect(outcome, String(peer)).toBeInstanceOf(ApiError)
      expect((outcome as ApiError).code).toBe('unauthorized')
      expect((outcome as ApiError).detail).toBe('dev_bypass_refused')
    }
  })

  it('a wrong token from loopback is a mismatch, not a refused bypass', () => {
    const outcome = call('127.0.0.1', { authorization: 'Bearer nope' })
    expect((outcome as ApiError).detail).toBe('token_mismatch')
  })
})

describe('devBypassNoticeLine', () => {
  it('is fixed text that says the API is open on loopback, with no values', () => {
    const line = devBypassNoticeLine()
    expect(line).toContain('startup_auth')
    expect(line).toMatch(/open on loopback/)
    expect(line).toMatch(/empty token/)
    expect(line).not.toContain(TOKEN)
    expect(line).not.toMatch(/=\s*(true|false)\b/)
  })
})
