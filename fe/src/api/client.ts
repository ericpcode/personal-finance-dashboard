/**
 * HTTP implementation of ApiClient.
 *
 * - Sends "Authorization: Bearer <token>" and nothing else identifying.
 * - Parses every response with a Zod schema; a bad shape throws ApiError.
 * - Never puts the token, headers or bodies into errors.
 * - Reads only the safe parts of an error body (code, reason, ref) and never
 *   the server's message or fields. See errors.ts.
 * - A 401 calls onUnauthorized (which locks the app), logs one line (without
 *   the token), and throws. A 401 is never retried and clearing the cache on
 *   lock would drop it, so it is logged here. Every other failed attempt is
 *   logged by the query client, which knows the attempt number.
 */
import type { z } from 'zod'
import { API_BASE_URL } from './config.ts'
import { ApiError, kindForStatus, parseErrorBody } from './errors.ts'
import { logApiFailure } from './log.ts'
import {
  accountsResponseSchema,
  cashSchema,
  categoriesResponseSchema,
  holdingsSchema,
  monthlySummarySchema,
  netWorthHistorySchema,
  netWorthSchema,
  spendingSchema,
  transactionSummarySchema,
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

function isTimeout(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'TimeoutError'
  )
}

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
          // An empty token (development only) sends no Authorization at all.
          ...(options.token !== ''
            ? { Authorization: `Bearer ${options.token}` }
            : {}),
        },
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (cause) {
      // AbortSignal.timeout() rejects with a TimeoutError. Nothing else about
      // the failure (its message can include the URL) is kept.
      throw new ApiError(isTimeout(cause) ? 'timeout' : 'network', { path })
    }

    const { status } = response
    if (!response.ok) {
      let body: unknown
      try {
        body = await response.json()
      } catch {
        body = undefined
      }
      const error = new ApiError(kindForStatus(status), {
        status,
        path,
        ...parseErrorBody(body),
      })
      if (error.kind === 'unauthorized') {
        options.onUnauthorized?.()
        logApiFailure(error, 1)
      }
      throw error
    }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      throw new ApiError('invalid_response', { status, path })
    }
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      // Paths and issue codes only: messages and received values can hold
      // real data and are never kept.
      throw new ApiError('invalid_response', {
        status,
        path,
        paths: parsed.error.issues.map((issue) => issue.path.join('.')),
        issueCodes: parsed.error.issues.map((issue) => issue.code),
      })
    }
    return parsed.data
  }

  return {
    getAccounts: (o) =>
      get('/accounts', accountsResponseSchema, {
        include_inactive: o?.includeInactive,
      }),
    getCategories: () => get('/categories', categoriesResponseSchema),
    getCash: () => get('/cash', cashSchema),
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
        // Left out for the default, so existing URLs and logs look the same.
        sort: f?.sort === 'newest' ? undefined : f?.sort,
        cursor: f?.cursor,
        from: f?.from,
        to: f?.to,
        account_id: f?.accountId,
        category_id: f?.categoryId,
        // The API accepts only "true"; leave the parameter out otherwise.
        uncategorized: f?.uncategorized ? 'true' : undefined,
        flow_type: f?.flowType,
      }),
    getTransactionSummary: (f) =>
      get('/transactions/summary', transactionSummarySchema, {
        from: f?.from,
        to: f?.to,
        account_id: f?.accountId,
        category_id: f?.categoryId,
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
  try {
    await createHttpClient({ token }).getAccounts()
  } catch (error) {
    // The query client is not involved here, so log the attempt (a 401 was
    // already logged by the client).
    if (!(error instanceof ApiError) || error.kind !== 'unauthorized') {
      logApiFailure(error, 1)
    }
    throw error
  }
}
