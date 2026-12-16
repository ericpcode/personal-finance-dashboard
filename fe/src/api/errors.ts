/**
 * Errors from the API client. Messages are generic on purpose: they never
 * contain the token, request headers, URLs with parameters, or response
 * bodies, so they are safe to show or log.
 */
export type ApiErrorKind =
  | 'unauthorized' // 401: the token is missing, wrong or expired
  | 'bad_request' // 400/404: the app asked for something the API rejects
  | 'server' // 5xx or any other unexpected status
  | 'network' // the request never completed
  | 'invalid_response' // the body did not match the expected shape

const MESSAGES: Record<ApiErrorKind, string> = {
  unauthorized: 'The access token was rejected.',
  bad_request: 'The server rejected the request.',
  server: 'The server had a problem.',
  network: 'Could not reach the server.',
  invalid_response: 'The server sent data in an unexpected format.',
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  /** For invalid_response only: the paths that failed (never their values). */
  readonly paths: string[]

  constructor(kind: ApiErrorKind, paths: string[] = []) {
    super(MESSAGES[kind])
    this.name = 'ApiError'
    this.kind = kind
    this.paths = paths
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}
