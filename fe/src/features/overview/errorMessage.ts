import { isApiError } from '@/api/errors.ts'

/** A generic, safe message: no response data, only what kind of failure. */
export function errorMessage(error: unknown, what: string): string {
  if (isApiError(error)) {
    if (error.kind === 'network') return 'Could not reach the server.'
    if (error.kind === 'invalid_response') {
      return 'The server sent data in an unexpected format.'
    }
  }
  return `${what} could not be loaded.`
}
