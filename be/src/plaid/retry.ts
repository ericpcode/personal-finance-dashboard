/**
 * Retries for transient Plaid failures: network errors, timeouts, HTTP 429,
 * and HTTP 5xx. Permanent codes (ITEM_LOGIN_REQUIRED, the codes that set an
 * item to `error`, product skips, and pagination mutations, which sync.ts
 * handles itself) are never retried, and neither are our own errors.
 *
 * withRetries() wraps a client so every Plaid call made for one institution
 * (one access token) shares a budget of `retries` retries, with exponential
 * backoff between attempts. Nothing here logs; the retry count is returned
 * for the caller's summary.
 */
import { PlaidError, PlaidTimeoutError } from 'plaid'
import type { PlaidSyncClient } from './client.js'
import {
  ERROR_STATUS_CODES,
  errorCode,
  LocalSyncError,
  MUTATION_CODE,
  SKIP_PRODUCT_CODES,
} from './errors.js'

const PERMANENT_CODES = new Set([
  'ITEM_LOGIN_REQUIRED',
  MUTATION_CODE,
  ...ERROR_STATUS_CODES,
  ...SKIP_PRODUCT_CODES,
])

/** Node and undici codes for a request that never got a response. */
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
])

function networkCode(error: object): boolean {
  for (const candidate of [error, (error as { cause?: unknown }).cause]) {
    if (candidate && typeof candidate === 'object') {
      const code = (candidate as { code?: unknown }).code
      if (typeof code === 'string' && NETWORK_CODES.has(code)) return true
    }
  }
  return false
}

/** True if retrying the same request might succeed. */
export function isTransientError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  if (error instanceof LocalSyncError) return false
  if (PERMANENT_CODES.has(errorCode(error))) return false
  if (error instanceof PlaidTimeoutError) return true
  const status = (error as { statusCode?: unknown }).statusCode
  if (typeof status === 'number') return status === 429 || status >= 500
  // The SDK reports a request that got no response as a PlaidError without
  // a status code.
  if (error instanceof PlaidError) return true
  return networkCode(error)
}

export interface RetryOptions {
  /** Retries per institution (access token). Default 2. */
  retries?: number
  /** First delay; doubles each retry. Default 2000 ms. */
  baseDelayMs?: number
  /** For tests. */
  sleep?: (ms: number) => Promise<void>
}

export interface RetryStats {
  /** Retries made, across all institutions. */
  retries: number
}

const SUB_CLIENTS = new Set(['accounts', 'transactions', 'investments'])

/** Wrap a Plaid client so transient failures are retried with backoff. */
export function withRetries(
  plaid: PlaidSyncClient,
  options: RetryOptions = {},
): { client: PlaidSyncClient; stats: RetryStats } {
  const retries = options.retries ?? 2
  const baseDelayMs = options.baseDelayMs ?? 2000
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const stats: RetryStats = { retries: 0 }
  // Retries used per access token. In memory only, never printed.
  const used = new Map<string, number>()

  async function call<T>(token: string, run: () => Promise<T>): Promise<T> {
    for (;;) {
      try {
        return await run()
      } catch (error) {
        const count = used.get(token) ?? 0
        if (count >= retries || !isTransientError(error)) throw error
        used.set(token, count + 1)
        stats.retries++
        await sleep(baseDelayMs * 2 ** count)
      }
    }
  }

  function wrapSub(sub: object): object {
    return new Proxy(sub, {
      get(target, prop, receiver) {
        const value: unknown = Reflect.get(target, prop, receiver)
        if (typeof value !== 'function') return value
        return (...args: unknown[]) => {
          const request = args[0] as { access_token?: unknown } | undefined
          const token =
            typeof request?.access_token === 'string'
              ? request.access_token
              : ''
          return call(token, () =>
            Promise.resolve(value.apply(target, args) as unknown),
          )
        }
      },
    })
  }

  const cache = new Map<PropertyKey, object>()
  const client = new Proxy(plaid, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver)
      if (
        !SUB_CLIENTS.has(String(prop)) ||
        !value ||
        typeof value !== 'object'
      ) {
        return value
      }
      let wrapped = cache.get(prop)
      if (!wrapped) {
        wrapped = wrapSub(value)
        cache.set(prop, wrapped)
      }
      return wrapped
    },
  })
  return { client, stats }
}
