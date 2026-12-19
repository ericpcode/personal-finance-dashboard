import { createHash, timingSafeEqual } from 'node:crypto'
import type { RequestHandler } from 'express'
import { ApiError } from './errors.js'
import { formatLine } from './requestLog.js'

const sha256 = (value: string) => createHash('sha256').update(value).digest()

/**
 * The line logged (at warn level) every time the development bypass is on.
 * Fixed text only: no token, no setting values.
 */
export function devBypassNoticeLine(): string {
  return formatLine({
    event: 'startup_auth',
    mode: 'dev_empty_token',
    notice:
      'development only: the API is open on loopback and accepts an empty token',
  })
}

export interface BearerAuthOptions {
  /**
   * Development only (see devEmptyTokenEnabled): accept a request that sends
   * no token at all, if it passes the loopback checks below. Default off.
   */
  devEmptyToken?: boolean
}

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

/** True if a socket address is the local machine (IPv4, IPv6, or mapped). */
function isLoopbackPeer(address: string | undefined): boolean {
  if (!address) return false
  const a = address.toLowerCase().replace(/^::ffff:/, '')
  return a === '::1' || /^127(\.\d{1,3}){3}$/.test(a)
}

/** "localhost", "127.0.0.1" or "[::1]", with or without a port. */
function isLocalHostHeader(host: string | undefined): boolean {
  if (!host) return false
  const name = host.toLowerCase().replace(/:\d{1,5}$/, '')
  return LOOPBACK_NAMES.has(name)
}

/** An http(s) origin on localhost, 127.0.0.1 or [::1], any port. */
function isLocalOrigin(origin: string): boolean {
  try {
    const url = new URL(origin)
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      LOOPBACK_NAMES.has(url.hostname.toLowerCase())
    )
  } catch {
    return false
  }
}

/**
 * The development bypass for ONE request: it is only for a request that sent
 * no token. The peer must be loopback, the Host header must be a local name
 * (so a DNS-rebinding page, whose Host is the attacker's, is refused even
 * though its connection comes from loopback), and an Origin header, if any,
 * must be a local one.
 */
function devBypassAllowed(req: Parameters<RequestHandler>[0]): boolean {
  if (!isLoopbackPeer(req.socket.remoteAddress)) return false
  if (!isLocalHostHeader(req.headers.host)) return false
  const origin = req.headers.origin
  if (origin !== undefined && !isLocalOrigin(origin)) return false
  return true
}

/** No token sent: no header, an empty one, or "Bearer" with nothing after it. */
const hasNoToken = (header: string | undefined) =>
  header === undefined || /^Bearer\s*$/.test(header) || header === ''

/**
 * Require "Authorization: Bearer <token>" when a token is configured.
 * Both sides are hashed first, so the constant-time comparison always sees
 * equal-length input and doesn't leak the token's length. The token and the
 * header are never logged or echoed.
 *
 * With `devEmptyToken` (never in production) a request with no token at all
 * may pass if devBypassAllowed. A wrong or non-empty token is always checked
 * normally. Without the option the behaviour is exactly as before.
 */
export function bearerAuth(
  token: string | undefined,
  options: BearerAuthOptions = {},
): RequestHandler {
  if (token === undefined) return (_req, _res, next) => next()
  const expected = sha256(token)
  const devEmptyToken = options.devEmptyToken === true
  return (req, res, next) => {
    const header = req.headers.authorization
    const match = /^Bearer (.+)$/.exec(header ?? '')
    const supplied = sha256(match?.[1] ?? '')
    if (match && timingSafeEqual(supplied, expected)) {
      next()
      return
    }
    let refusedBypass = false
    if (devEmptyToken && hasNoToken(header)) {
      if (devBypassAllowed(req)) {
        next()
        return
      }
      refusedBypass = true
    }
    res.set('WWW-Authenticate', 'Bearer')
    // The response is the same either way. Only the log line says which:
    // no bearer token supplied (header absent or not in "Bearer ..." form),
    // or a token that does not match, or a no-token request that the
    // development bypass refused (a non-local Host, Origin, or peer).
    next(
      new ApiError(
        'unauthorized',
        [],
        refusedBypass
          ? 'dev_bypass_refused'
          : match
            ? 'token_mismatch'
            : 'token_missing',
      ),
    )
  }
}
