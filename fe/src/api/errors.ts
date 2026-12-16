/**
 * Errors from the API client. Messages are generic on purpose: they never
 * contain the token, request headers, URLs with parameters, or response
 * bodies, so they are safe to show or log.
 *
 * The backend sends { error: { status, code, reason?, message, ref, fields? } }
 * (see docs/API.md). Only a closed set of those values is ever kept: `code`
 * and `reason` if they are in the lists below, `ref` if it is exactly 8 hex
 * characters. The server's `message` and `fields` are never read, so nothing
 * the server (or something pretending to be it) says can reach the screen or
 * the console. Everything is checked again here, in the constructor, so any
 * ApiError is safe to show and log whoever made it.
 */
export type ApiErrorKind =
  | 'unauthorized' // 401: the token is missing, wrong or expired
  | 'bad_request' // 400: the app asked for something the API rejects
  | 'not_found' // 404: no such endpoint (the app and server may differ)
  | 'server' // 500 or any other unexpected status
  | 'unavailable' // 503: the server is up but cannot do its job (see reason)
  | 'network' // the request never completed
  | 'timeout' // the request took too long and was cancelled
  | 'invalid_response' // the body did not match the expected shape

export const ERROR_CODES = [
  'invalid_request',
  'unauthorized',
  'not_found',
  'internal_error',
  'service_unavailable',
] as const
export type ApiErrorCode = (typeof ERROR_CODES)[number]

export const ERROR_REASONS = [
  'schema_out_of_date',
  'database_unavailable',
  'query_timeout',
] as const
export type ApiErrorReason = (typeof ERROR_REASONS)[number]

/** The status each code goes with. A code on the wrong status is ignored. */
export const CODE_STATUS: Record<ApiErrorCode, number> = {
  invalid_request: 400,
  unauthorized: 401,
  not_found: 404,
  internal_error: 500,
  service_unavailable: 503,
}

const MESSAGES: Record<ApiErrorKind, string> = {
  unauthorized: 'The access token was rejected.',
  bad_request: 'The server rejected the request.',
  not_found: 'The server could not find that.',
  server: 'The server had a problem.',
  unavailable: 'The service is temporarily unavailable.',
  network: 'Could not reach the server.',
  timeout: 'The server took too long to respond.',
  invalid_response: 'The server sent data in an unexpected format.',
}

export type ApiErrorDetails = {
  status?: number
  code?: string
  reason?: string
  ref?: string
  /** The endpoint, such as "/net-worth". Never a query string. */
  path?: string
  /** invalid_response only: the paths that failed (never their values). */
  paths?: string[]
  /** invalid_response only: Zod issue codes (never their messages). */
  issueCodes?: string[]
}

const REF = /^[0-9a-f]{8}$/
const PATH = /^\/[A-Za-z0-9_/-]{0,60}$/
const FIELD_PATH = /^[A-Za-z0-9_.-]{1,60}$/
const ISSUE_CODE = /^[a-z_]{1,40}$/
const MAX_LISTED = 10

const inList = <T extends string>(list: readonly T[], value: unknown) =>
  list.find((item) => item === value)

function safeList(values: unknown, pattern: RegExp): string[] {
  if (!Array.isArray(values)) return []
  const kept = values.filter(
    (v): v is string => typeof v === 'string' && pattern.test(v),
  )
  return [...new Set(kept)].slice(0, MAX_LISTED)
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  readonly status: number | undefined
  readonly code: ApiErrorCode | undefined
  /** Only ever set on a 503 (service_unavailable). */
  readonly reason: ApiErrorReason | undefined
  /** The server's request id: 8 hex characters, safe to show and log. */
  readonly ref: string | undefined
  readonly path: string | undefined
  /** For invalid_response only: the paths that failed (never their values). */
  readonly paths: string[]
  readonly issueCodes: string[]

  constructor(kind: ApiErrorKind, details: ApiErrorDetails = {}) {
    super(MESSAGES[kind])
    this.name = 'ApiError'
    this.kind = kind
    this.status =
      typeof details.status === 'number' &&
      Number.isInteger(details.status) &&
      details.status >= 100 &&
      details.status <= 599
        ? details.status
        : undefined
    const code = inList(ERROR_CODES, details.code)
    this.code =
      code && (this.status === undefined || CODE_STATUS[code] === this.status)
        ? code
        : undefined
    this.reason =
      this.code === 'service_unavailable'
        ? inList(ERROR_REASONS, details.reason)
        : undefined
    this.ref =
      typeof details.ref === 'string' && REF.test(details.ref)
        ? details.ref
        : undefined
    const path = (details.path ?? '').split(/[?#]/)[0] ?? ''
    this.path = PATH.test(path) ? path : undefined
    this.paths = safeList(details.paths, FIELD_PATH)
    this.issueCodes = safeList(details.issueCodes, ISSUE_CODE)
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}

/** What kind of failure an HTTP status is. */
export function kindForStatus(status: number): ApiErrorKind {
  if (status === 401) return 'unauthorized'
  if (status === 400) return 'bad_request'
  if (status === 404) return 'not_found'
  if (status === 503) return 'unavailable'
  return 'server'
}

/**
 * Pick the safe parts out of an error response body. Anything else in it,
 * including the server's own message and field names, is thrown away.
 */
export function parseErrorBody(
  body: unknown,
): Pick<ApiErrorDetails, 'code' | 'reason' | 'ref'> {
  if (typeof body !== 'object' || body === null) return {}
  const error = (body as { error?: unknown }).error
  if (typeof error !== 'object' || error === null) return {}
  const { code, reason, ref } = error as Record<string, unknown>
  return {
    code: typeof code === 'string' ? code : undefined,
    reason: typeof reason === 'string' ? reason : undefined,
    ref: typeof ref === 'string' ? ref : undefined,
  }
}

/** True for failures that trying again cannot fix. */
export function isPermanent(error: ApiError): boolean {
  return (
    error.kind === 'unauthorized' ||
    error.kind === 'bad_request' ||
    error.kind === 'not_found' ||
    error.kind === 'invalid_response' ||
    // Only running the migrations fixes this one.
    error.reason === 'schema_out_of_date'
  )
}
