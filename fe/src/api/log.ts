/**
 * One console line for each failed API attempt, so a problem can be matched to
 * the backend's log line with the same `ref` (see docs/API.md).
 *
 * A line holds only closed or pattern-checked values: the error kind, HTTP
 * status, catalog code and reason, ref, the endpoint path (no query string),
 * the attempt number, and for a bad response the failing paths and Zod issue
 * codes. ApiError has already checked every one of them, and they are checked
 * again here. Never logged: the token, headers, request or response bodies,
 * query strings, the server's message or fields, Zod messages, or received
 * values.
 *
 * 4xx use console.warn. 5xx, network failures, timeouts, and bad responses
 * use console.error.
 */
import { isApiError } from './errors.ts'

const KIND = /^[a-z_]{1,20}$/
const WARN_KINDS = new Set(['unauthorized', 'bad_request', 'not_found'])

function pair(key: string, value: string | number | undefined): string[] {
  return value === undefined ? [] : [`${key}=${value}`]
}

export function formatApiFailure(error: unknown, attempt: number): string {
  const n =
    Number.isInteger(attempt) && attempt >= 1 && attempt <= 99 ? attempt : 1
  if (!isApiError(error)) {
    // A bug in our own code. The message could say anything, so it is left out.
    return `[api] request failed kind=unexpected attempt=${n}`
  }
  const kind = KIND.test(error.kind) ? error.kind : 'unexpected'
  return [
    '[api] request failed',
    ...pair('kind', kind),
    ...pair('status', error.status),
    ...pair('code', error.code),
    ...pair('reason', error.reason),
    ...pair('ref', error.ref),
    ...pair('path', error.path),
    ...pair('attempt', n),
    ...(error.paths.length ? [`paths=${error.paths.join(',')}`] : []),
    ...(error.issueCodes.length
      ? [`issues=${error.issueCodes.join(',')}`]
      : []),
  ].join(' ')
}

export function logApiFailure(error: unknown, attempt: number): void {
  // 4xx is the caller's side (warn); everything else is an error.
  const warn =
    isApiError(error) &&
    (WARN_KINDS.has(error.kind) ||
      (error.status !== undefined && error.status >= 400 && error.status < 500))
  const line = formatApiFailure(error, attempt)
  if (warn) console.warn(line)
  else console.error(line)
}
