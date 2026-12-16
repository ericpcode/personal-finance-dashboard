import { Router } from 'express'
import { z } from 'zod'
import { listCategories } from '../db/queries/categories.js'
import type { RouteContext } from './context.js'
import { parseQuery } from './params.js'

// No parameters: anything sent is rejected.
const query = z.strictObject({})

export function categoriesRouter({ db }: RouteContext): Router {
  const router = Router()
  router.get('/categories', async (req, res) => {
    parseQuery(query, req)
    res.json({ categories: await listCategories(db) })
  })
  return router
}
