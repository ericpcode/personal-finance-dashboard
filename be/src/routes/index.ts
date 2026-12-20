import { Router } from 'express'
import { bearerAuth, type BearerAuthOptions } from '../http/auth.js'
import { notFoundHandler } from '../http/errors.js'
import { recordMount } from '../http/requestLog.js'
import { accountsRouter } from './accounts.js'
import { cashRouter } from './cash.js'
import { categoriesRouter } from './categories.js'
import type { RouteContext } from './context.js'
import { holdingsRouter } from './holdings.js'
import { netWorthRouter } from './netWorth.js'
import { spendingRouter } from './spending.js'
import { summaryRouter } from './summary.js'
import { transactionsRouter } from './transactions.js'

/**
 * Everything under /api. Read-only: only GET routes exist, so any other
 * method (and any unknown path) gets the generic not_found. Authentication
 * runs first, so an unauthenticated caller can't tell which paths exist.
 */
export function apiRouter(
  context: RouteContext,
  token: string | undefined,
  auth: BearerAuthOptions = {},
): Router {
  const router = Router()
  router.use((req, res, next) => {
    // Express forgets the mount path when an error unwinds the router, and the
    // request log wants the full route pattern.
    recordMount(res, req.baseUrl)
    next()
  })
  router.use(bearerAuth(token, auth))
  router.use((_req, res, next) => {
    // Private financial data: never cache it.
    res.set('Cache-Control', 'no-store')
    next()
  })
  router.use(accountsRouter(context))
  router.use(categoriesRouter(context))
  router.use(netWorthRouter(context))
  router.use(summaryRouter(context))
  router.use(cashRouter(context))
  router.use(spendingRouter(context))
  router.use(transactionsRouter(context))
  router.use(holdingsRouter(context))
  router.use(notFoundHandler)
  return router
}
