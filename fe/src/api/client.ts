/**
 * HTTP implementation of ApiClient.
 *
 * - Sends "Authorization: Bearer <token>" and nothing else identifying.
 * - Parses every response with a Zod schema; a bad shape throws ApiError.
 * - Never logs, and never puts the token, headers or bodies into errors.
 * - A 401 calls onUnauthorized (which locks the app) and then throws.
 */
import type { z } from 'zod'
import { API_BASE_URL } from './config.ts'
import { ApiError } from './errors.ts'
import {
  accountsResponseSchema,
  categoriesResponseSchema,
  holdingsSchema,
  monthlySummarySchema,
  netWorthHistorySchema,
  netWorthSchema,
  spendingSchema,
  transactionsSchema,
} from './schemas.ts'
import type { ApiClient } from './types.ts'

const REQUEST_TIMEOUT_MS = 20_000

export type HttpClientOptions = {
  token: string
  baseUrl?: string
  /** Called on any 401, before the error is thrown. */
  onUnauthorized?: () => void
}

type Params = Record<string, string | number | boolean | undefined>

function toQuery(params: Params): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

export function createHttpClient(options: HttpClientOptions): ApiClient {
  const base = (options.baseUrl ?? API_BASE_URL).replace(/\/+$/, '')

  async function get<S extends z.ZodType>(
    path: string,
    schema: S,
    params: Params = {},
  ): Promise<z.infer<S>> {
    let response: Response
    try {
      response = await fetch(`${base}/api${path}${toQuery(params)}`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${options.token}`,
        },
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      throw new ApiError('network')
    }

    if (response.status === 401) {
      options.onUnauthorized?.()
      throw new ApiError('unauthorized')
    }
    if (response.status === 400 || response.status === 404) {
      throw new ApiError('bad_request')
    }
    if (!response.ok) throw new ApiError('server')

    let body: unknown
    try {
      body = await response.json()
    } catch {
      throw new ApiError('invalid_response')
    }
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      // Field paths only: values may be real data and are never kept.
      const paths = parsed.error.issues.map((issue) => issue.path.join('.'))
      throw new ApiError('invalid_response', paths)
    }
    return parsed.data
  }

  return {
    getAccounts: (o) =>
      get('/accounts', accountsResponseSchema, {
        include_inactive: o?.includeInactive,
      }),
    getCategories: () => get('/categories', categoriesResponseSchema),
    getNetWorth: (o) => get('/net-worth', netWorthSchema, { date: o?.date }),
    getNetWorthHistory: (o) =>
      get('/net-worth/history', netWorthHistorySchema, {
        from: o?.from,
        to: o?.to,
      }),
    getMonthlySummary: (o) =>
      get('/summary/monthly', monthlySummarySchema, {
        from: o?.from,
        to: o?.to,
      }),
    getSpendingByCategory: (o) =>
      get('/spending/categories', spendingSchema, {
        month: o?.month,
        from: o?.from,
        to: o?.to,
        level: o?.level,
      }),
    getTransactions: (f) =>
      get('/transactions', transactionsSchema, {
        limit: f?.limit,
        cursor: f?.cursor,
        from: f?.from,
        to: f?.to,
        account_id: f?.accountId,
        category_id: f?.categoryId,
        // The API accepts only "true"; leave the parameter out otherwise.
        uncategorized: f?.uncategorized ? 'true' : undefined,
        flow_type: f?.flowType,
      }),
    getHoldings: () => get('/holdings', holdingsSchema),
  }
}

/**
 * Check a token the user just typed, using the cheapest endpoint. Resolves if
 * the server accepts it; throws ApiError('unauthorized') if it does not, and
 * 'network' or 'server' if the check could not be completed (so a down server
 * is not reported as a wrong token).
 */
export async function verifyToken(token: string): Promise<void> {
  await createHttpClient({ token }).getAccounts()
}
