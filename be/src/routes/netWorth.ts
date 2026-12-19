import { Router } from 'express'
import { z } from 'zod'
import { addDays, dateInZone, daysBetween } from '../config/time.js'
import { getNetWorth, getNetWorthHistory } from '../db/queries/netWorth.js'
import type { RouteContext } from './context.js'
import { assertRange, isoDate, parseQuery } from './params.js'

/** Longest history range, in days from the first day to the last. */
export const MAX_HISTORY_DAYS = 731
const DEFAULT_HISTORY_DAYS = 365

const netWorthQuery = z.strictObject({ date: isoDate.optional() })
const historyQuery = z.strictObject({
  from: isoDate.optional(),
  to: isoDate.optional(),
})

export function netWorthRouter({ db, timeZone, now }: RouteContext): Router {
  const router = Router()
  const today = () => dateInZone(now(), timeZone)

  router.get('/net-worth', async (req, res) => {
    const q = parseQuery(netWorthQuery, req)
    res.json(await getNetWorth(db, { date: q.date ?? today(), today: today() }))
  })

  router.get('/net-worth/history', async (req, res) => {
    const q = parseQuery(historyQuery, req)
    // Defaults: the last 365 days, ending today (or at `to`).
    const to = q.to ?? today()
    const from = q.from ?? addDays(to, -(DEFAULT_HISTORY_DAYS - 1))
    assertRange(from, to, daysBetween, MAX_HISTORY_DAYS)
    res.json({ from, to, points: await getNetWorthHistory(db, { from, to }) })
  })
  return router
}
