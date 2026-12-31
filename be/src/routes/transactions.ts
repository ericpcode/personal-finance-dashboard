import { type Request, Router } from 'express'
import { z } from 'zod'
import {
  CursorSortMismatchError,
  DEFAULT_PAGE_SIZE,
  DEFAULT_SORT,
  decodeCursorFor,
  InvalidCursorError,
  listTransactions,
  MAX_PAGE_SIZE,
  summarizeTransactions,
  TRANSACTION_SORTS,
  type TransactionsMatch,
} from '../db/queries/transactions.js'
import { ApiError } from '../http/errors.js'
import type { RouteContext } from './context.js'
import { flowTypeParam, isoDate, parseQuery, uuid } from './params.js'

/**
 * One query schema for the list and its summary, so both accept exactly the
 * same filters. The summary accepts (and ignores) limit, cursor and sort, so
 * the list's own query string can be reused as is.
 */
const query = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE),
  // Bounded: a cursor is a short opaque string.
  cursor: z.string().min(1).max(200).optional(),
  // Order only; never changes which rows match.
  sort: z.enum(TRANSACTION_SORTS).default(DEFAULT_SORT),
  from: isoDate.optional(),
  to: isoDate.optional(),
  account_id: uuid.optional(),
  category_id: uuid.optional(),
  // Only "true" is accepted: there is no "false" filter, just leave it out.
  uncategorized: z.literal('true').optional(),
  flow_type: flowTypeParam.optional(),
})

/** Parse and check the shared parameters; the same rules for both routes. */
function parseTransactionsQuery(req: Request) {
  const q = parseQuery(query, req)
  if (q.from && q.to && q.from > q.to) {
    throw new ApiError('invalid_request', ['from', 'to'])
  }
  // Either one category, or the rows with none; never both.
  if (q.uncategorized && q.category_id) {
    throw new ApiError('invalid_request', ['category_id', 'uncategorized'])
  }
  if (q.cursor) {
    try {
      decodeCursorFor(q.cursor, q.sort)
    } catch (error) {
      // A valid cursor from another sort names both, so the caller can tell
      // it apart from a corrupt cursor.
      if (error instanceof CursorSortMismatchError) {
        throw new ApiError('invalid_request', ['cursor', 'sort'])
      }
      if (error instanceof InvalidCursorError) {
        throw new ApiError('invalid_request', ['cursor'])
      }
      throw error
    }
  }
  const match: TransactionsMatch = {
    from: q.from,
    to: q.to,
    accountId: q.account_id,
    categoryId: q.category_id,
    uncategorized: q.uncategorized === 'true',
    flowType: q.flow_type,
  }
  return { q, match }
}

export function transactionsRouter({ db }: RouteContext): Router {
  const router = Router()
  // Registered before /transactions and any future /transactions/:id route.
  router.get('/transactions/summary', async (req, res) => {
    const { match } = parseTransactionsQuery(req)
    res.json(await summarizeTransactions(db, match))
  })
  router.get('/transactions', async (req, res) => {
    const { q, match } = parseTransactionsQuery(req)
    res.json(
      await listTransactions(db, {
        ...match,
        limit: q.limit,
        sort: q.sort,
        cursor: q.cursor,
      }),
    )
  })
  return router
}
