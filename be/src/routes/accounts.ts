import { Router } from 'express'
import { z } from 'zod'
import { listAccounts } from '../db/queries/accounts.js'
import { boolParam, parseQuery } from './params.js'
import type { RouteContext } from './context.js'

const query = z.strictObject({ include_inactive: boolParam.optional() })

export function accountsRouter({ db }: RouteContext): Router {
  const router = Router()
  router.get('/accounts', async (req, res) => {
    const q = parseQuery(query, req)
    res.json({
      accounts: await listAccounts(db, {
        includeInactive: q.include_inactive ?? false,
      }),
    })
  })
  return router
}
