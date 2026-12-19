/**
 * The closed catalog of HTTP errors. Every error response is built from an
 * entry here, so the status, code, and message are fixed text, never anything
 * taken from a caught error. docs/API.md documents each entry as a runbook.
 *
 * Existing codes are stable: invalid_request, unauthorized, not_found, and
 * internal_error keep their meaning. service_unavailable is new.
 */

export const ERROR_CATALOG = {
  invalid_request: { status: 400, message: 'The request is not valid.' },
  unauthorized: { status: 401, message: 'Authentication is required.' },
  not_found: { status: 404, message: 'Not found.' },
  internal_error: { status: 500, message: 'Something went wrong.' },
  service_unavailable: {
    status: 503,
    message: 'The service is temporarily unavailable.',
  },
} as const

export type ErrorCode = keyof typeof ERROR_CATALOG

/**
 * Why a 503 happened. Only 503 responses carry one, and only the classifier
 * chooses it (it is hardcoded there, never read from an error). `hint` is
 * fixed text for the log line, to say what to check first.
 */
export const REASONS = {
  schema_out_of_date: { hint: 'run npm run db:migrate' },
  database_unavailable: { hint: 'check the database is up and DATABASE_URL' },
  query_timeout: { hint: 'check database load and slow queries' },
} as const

export type Reason = keyof typeof REASONS

/**
 * Extra context that goes in the log line only, never in the response. It
 * separates cases that look the same to the caller (a 401 for no token and a
 * 401 for a wrong one, a 404 for an unknown route and for a missing record).
 */
export const LOG_DETAILS = [
  'token_missing',
  'token_mismatch',
  'dev_bypass_refused',
  'unknown_route',
  'record_not_found',
  'framework_rejected',
] as const

export type LogDetail = (typeof LOG_DETAILS)[number]
