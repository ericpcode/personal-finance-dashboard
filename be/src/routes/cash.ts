import { Router } from 'express'
import { z } from 'zod'
import { dateInZone } from '../config/time.js'
import { getCash } from '../db/queries/cash.js'
import type { RouteContext } from './context.js'
import { parseQuery } from './params.js'

/** No parameters: cash and card balances are always today's. */
const query = z.strictObject({})

export function cashRouter({ db, timeZone, now }: RouteContext): Router {
  const router = Router()
  router.get('/cash', async (req, res) => {
    parseQuery(query, req)
    res.json(await getCash(db, { today: dateInZone(now(), timeZone) }))
  })
  return router
}
