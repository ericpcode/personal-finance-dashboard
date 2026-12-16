import { isApiError, type ApiError } from '@/api/errors.ts'

/**
 * Safe text for a failed request: fixed sentences chosen by error kind, code,
 * and reason. Nothing from the server's message, fields, or body is used.
 */

/** The main sentence, for example "Net worth could not be loaded." */
export function errorMessage(error: unknown, what: string): string {
  if (isApiError(error)) {
    if (error.kind === 'network') return 'Could not reach the server.'
    if (error.kind === 'timeout') return 'The server took too long to respond.'
    if (error.kind === 'invalid_response') {
      return 'The server sent data in an unexpected format.'
    }
  }
  return `${what} could not be loaded.`
}

function cause(error: ApiError): string | undefined {
  switch (error.kind) {
    case 'unavailable':
      if (error.reason === 'schema_out_of_date') {
        return 'The database needs an update. Run the migrations, then try again.'
      }
      if (error.reason === 'database_unavailable') {
        return 'The server cannot reach its database right now.'
      }
      if (error.reason === 'query_timeout') {
        return 'The database took too long to answer.'
      }
      return 'The service is temporarily unavailable.'
    case 'server':
      return 'The server hit an unexpected error.'
    case 'bad_request':
      return 'The server rejected the request.'
    case 'not_found':
      return 'The server does not have this endpoint. The app and server may be different versions.'
    case 'network':
      return 'Check your connection, then try again.'
    case 'timeout':
      return 'Try again in a moment.'
    default:
      return undefined
  }
}

/** The second line: what went wrong, and the reference to find it in the log. */
export function errorDetail(error: unknown): {
  cause?: string
  ref?: string
} {
  if (!isApiError(error)) return {}
  return { cause: cause(error), ref: error.ref }
}
