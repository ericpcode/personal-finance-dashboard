import { createHash, timingSafeEqual } from 'node:crypto'
import type { RequestHandler } from 'express'
import { ApiError } from './errors.js'

const sha256 = (value: string) => createHash('sha256').update(value).digest()

/**
 * Require "Authorization: Bearer <token>" when a token is configured.
 * Both sides are hashed first, so the constant-time comparison always sees
 * equal-length input and doesn't leak the token's length. The token and the
 * header are never logged or echoed.
 */
export function bearerAuth(token: string | undefined): RequestHandler {
  if (token === undefined) return (_req, _res, next) => next()
  const expected = sha256(token)
  return (req, res, next) => {
    const match = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')
    const supplied = sha256(match?.[1] ?? '')
    if (match && timingSafeEqual(supplied, expected)) {
      next()
      return
    }
    res.set('WWW-Authenticate', 'Bearer')
    // The response is the same either way. Only the log line says which:
    // no bearer token supplied (header absent or not in "Bearer ..." form),
    // or a token that does not match.
    next(
      new ApiError(
        'unauthorized',
        [],
        match ? 'token_mismatch' : 'token_missing',
      ),
    )
  }
}
