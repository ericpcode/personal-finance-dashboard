import { Router } from 'express'
import { z } from 'zod'
import {
  addDays,
  monthInZone,
  monthStart,
  nextMonthStart,
} from '../config/time.js'
import { getSpendingByCategory } from '../db/queries/spending.js'
import { ApiError } from '../http/errors.js'
import type { RouteContext } from './context.js'
import { isoDate, isoMonth, parseQuery } from './params.js'

const query = z.strictObject({
  month: isoMonth.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  level: z.enum(['top', 'detailed']).default('top'),
})

export function spendingRouter({ db, timeZone, now }: RouteContext): Router {
  const router = Router()
  router.get('/spending/categories', async (req, res) => {
    const q = parseQuery(query, req)
    let from: string
    let to: string
    if (q.from || q.to) {
      // A range needs both ends and can't be mixed with `month`.
      if (!q.from || !q.to || q.month || q.from > q.to) {
        throw new ApiError('invalid_request', ['month', 'from', 'to'])
      }
      ;({ from, to } = q as { from: string; to: string })
    } else {
      const month = q.month ?? monthInZone(now(), timeZone)
      from = monthStart(month)
      to = addDays(nextMonthStart(month), -1)
    }
    res.json(await getSpendingByCategory(db, { from, to, level: q.level }))
  })
  return router
}
