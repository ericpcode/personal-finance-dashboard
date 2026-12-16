import { Router } from 'express'
import { z } from 'zod'
import {
  DEFAULT_PAGE_SIZE,
  decodeCursor,
  InvalidCursorError,
  listTransactions,
  MAX_PAGE_SIZE,
} from '../db/queries/transactions.js'
import { ApiError } from '../http/errors.js'
import type { RouteContext } from './context.js'
import { flowTypeParam, isoDate, parseQuery, uuid } from './params.js'

const query = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE),
  // Bounded: a cursor is a short opaque string.
  cursor: z.string().min(1).max(200).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  account_id: uuid.optional(),
  category_id: uuid.optional(),
  // Only "true" is accepted: there is no "false" filter, just leave it out.
  uncategorized: z.literal('true').optional(),
  flow_type: flowTypeParam.optional(),
})

export function transactionsRouter({ db }: RouteContext): Router {
  const router = Router()
  router.get('/transactions', async (req, res) => {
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
        decodeCursor(q.cursor)
      } catch (error) {
        if (error instanceof InvalidCursorError) {
          throw new ApiError('invalid_request', ['cursor'])
        }
        throw error
      }
    }
    res.json(
      await listTransactions(db, {
        limit: q.limit,
        cursor: q.cursor,
        from: q.from,
        to: q.to,
        accountId: q.account_id,
        categoryId: q.category_id,
        uncategorized: q.uncategorized === 'true',
        flowType: q.flow_type,
      }),
    )
  })
  return router
}
