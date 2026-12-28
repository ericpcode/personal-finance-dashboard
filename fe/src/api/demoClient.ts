import { ApiError } from './errors.ts'
import type { ApiClient } from './types.ts'

/**
 * Failures the demo can simulate, chosen with `?demo-error=<name>` in the URL
 * when the demo starts. They exist so every error message can be seen without
 * breaking a real backend. Only the demo client reads this: the real client
 * never looks at the URL. All values are fake.
 */
const DEMO_REF = '0badc0de'
export const DEMO_ERRORS = [
  'schema_out_of_date',
  'database_unavailable',
  'query_timeout',
  'server',
  'not_found',
  'bad_request',
  'network',
  'timeout',
  'bad_response',
] as const
export type DemoError = (typeof DEMO_ERRORS)[number]

export function readDemoError(search: string): DemoError | undefined {
  const value = new URLSearchParams(search).get('demo-error')
  return DEMO_ERRORS.find((name) => name === value)
}

function simulated(name: DemoError, path: string): ApiError {
  const at = { path, ref: DEMO_REF }
  switch (name) {
    case 'schema_out_of_date':
    case 'database_unavailable':
    case 'query_timeout':
      return new ApiError('unavailable', {
        ...at,
        status: 503,
        code: 'service_unavailable',
        reason: name,
      })
    case 'server':
      return new ApiError('server', {
        ...at,
        status: 500,
        code: 'internal_error',
      })
    case 'not_found':
      return new ApiError('not_found', {
        ...at,
        status: 404,
        code: 'not_found',
      })
    case 'bad_request':
      return new ApiError('bad_request', {
        ...at,
        status: 400,
        code: 'invalid_request',
      })
    case 'network':
      return new ApiError('network', { path })
    case 'timeout':
      return new ApiError('timeout', { path })
    case 'bad_response':
      return new ApiError('invalid_response', {
        status: 200,
        path,
        paths: ['net_worth'],
        issueCodes: ['invalid_type'],
      })
  }
}

/**
 * The demo client, with its fake data loaded on first use as a separate
 * chunk so it stays out of the main bundle. Loading it fetches a static file
 * from this app's own origin; it never calls the API.
 */
export function createLazyDemoClient(
  search: string = globalThis.location?.search ?? '',
): ApiClient {
  let loaded: Promise<ApiClient> | undefined
  const load = () =>
    (loaded ??= import('@/demo/data.ts').then((m) => m.createDemoClient()))
  // Read once, when the demo starts, so the page can change its own URL
  // without the failure disappearing.
  const failure = readDemoError(search)
  const call = async <T>(
    path: string,
    run: (client: ApiClient) => Promise<T>,
  ): Promise<T> => {
    if (failure) throw simulated(failure, path)
    return run(await load())
  }
  return {
    getAccounts: (o) => call('/accounts', (c) => c.getAccounts(o)),
    getCategories: () => call('/categories', (c) => c.getCategories()),
    getNetWorth: (o) => call('/net-worth', (c) => c.getNetWorth(o)),
    getNetWorthHistory: (o) =>
      call('/net-worth/history', (c) => c.getNetWorthHistory(o)),
    getMonthlySummary: (o) =>
      call('/summary/monthly', (c) => c.getMonthlySummary(o)),
    getSpendingByCategory: (o) =>
      call('/spending/categories', (c) => c.getSpendingByCategory(o)),
    getTransactions: (f) => call('/transactions', (c) => c.getTransactions(f)),
    getTransactionSummary: (f) =>
      call('/transactions/summary', (c) => c.getTransactionSummary(f)),
    getHoldings: () => call('/holdings', (c) => c.getHoldings()),
    getCash: () => call('/cash', (c) => c.getCash()),
  }
}
