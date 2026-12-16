import { Router } from 'express'
import { z } from 'zod'
import { addMonths, monthInZone } from '../config/time.js'
import { getMonthlySummary } from '../db/queries/summary.js'
import type { RouteContext } from './context.js'
import { assertRange, isoMonth, parseQuery } from './params.js'

/** Most months in one response. */
export const MAX_SUMMARY_MONTHS = 36
const DEFAULT_SUMMARY_MONTHS = 12

const query = z.strictObject({
  from: isoMonth.optional(),
  to: isoMonth.optional(),
})

/** Months from `from` to `to`, counting both ends, minus one. */
function monthSpan(from: string, to: string): number {
  const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5))
  return index(to) - index(from)
}

export function summaryRouter({ db, timeZone, now }: RouteContext): Router {
  const router = Router()
  router.get('/summary/monthly', async (req, res) => {
    const q = parseQuery(query, req)
    // Defaults: the last 12 months, ending with the current one.
    const to = q.to ?? monthInZone(now(), timeZone)
    const from = q.from ?? addMonths(to, -(DEFAULT_SUMMARY_MONTHS - 1))
    assertRange(from, to, monthSpan, MAX_SUMMARY_MONTHS - 1)
    res.json({ from, to, months: await getMonthlySummary(db, { from, to }) })
  })
  return router
}
