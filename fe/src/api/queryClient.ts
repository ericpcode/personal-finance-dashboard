import { QueryClient } from '@tanstack/react-query'
import { isApiError } from './errors.ts'

/**
 * In-memory cache only (never persisted, so financial data never reaches
 * storage). Do not retry errors that retrying cannot fix: a rejected token,
 * a rejected request, or a response in the wrong shape.
 */
export function createQueryClient(
  options: { retry?: boolean } = {},
): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        retry: (failureCount, error) => {
          if (options.retry === false) return false
          if (
            isApiError(error) &&
            ['unauthorized', 'bad_request', 'invalid_response'].includes(
              error.kind,
            )
          ) {
            return false
          }
          return failureCount < 2
        },
      },
    },
  })
}
