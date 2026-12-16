import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { bearerAuth } from './auth.js'
import { errorHandler } from './errors.js'

const TOKEN = 'fake-api-token-0123456789-abcdefghijklmnop'

function app(token: string | undefined) {
  const a = express()
  a.use(bearerAuth(token))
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
