import { QueryClient } from '@tanstack/react-query'
import { isApiError, isPermanent } from './errors.ts'
import { logApiFailure } from './log.ts'

/**
 * In-memory cache only (never persisted, so financial data never reaches
 * storage). Do not retry errors that retrying cannot fix: a rejected token,
 * a rejected or unknown request, a response in the wrong shape, or a database
 * that needs its migrations run.
 *
 * Every failed attempt is logged here, with its attempt number (the retry
 * function runs once per failure, counting from 0). A 401 is the exception:
 * the HTTP client logs it, because locking the app clears the cache first.
 */
export function createQueryClient(
  options: { retry?: boolean } = {},
): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        retry: (failureCount, error) => {
          if (!(isApiError(error) && error.kind === 'unauthorized')) {
            logApiFailure(error, failureCount + 1)
          }
          if (options.retry === false) return false
          if (isApiError(error) && isPermanent(error)) return false
          return failureCount < 2
        },
      },
    },
  })
}
