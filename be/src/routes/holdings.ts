import { Router } from 'express'
import { z } from 'zod'
import { getHoldings } from '../db/queries/holdings.js'
import type { RouteContext } from './context.js'
import { parseQuery } from './params.js'

const query = z.strictObject({})

export function holdingsRouter({ db }: RouteContext): Router {
  const router = Router()
  router.get('/holdings', async (req, res) => {
    parseQuery(query, req)
    res.json(await getHoldings(db))
  })
  return router
}
