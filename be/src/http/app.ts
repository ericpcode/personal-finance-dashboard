import express, { type Express } from 'express'
import { DEFAULT_APP_TIMEZONE } from '../config/env.js'
import type { Db } from '../db/queries/run.js'
import { apiRouter } from '../routes/index.js'
import { errorHandler } from './errors.js'

export interface AppOptions {
  /** Without a database only /health is served. */
  db?: Db
  /** Bearer token for /api. Unset means /api is open (development only). */
  apiToken?: string
  /** APP_TIMEZONE. */
  timeZone?: string
  /** Clock, for tests. */
  now?: () => Date
}

export function createApp(options: AppOptions = {}): Express {
  const app = express()
  app.disable('x-powered-by')
  // No body parser: nothing in this API accepts a request body.

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' })
  })

  if (options.db) {
    app.use(
      '/api',
      apiRouter(
        {
          db: options.db,
          timeZone: options.timeZone ?? DEFAULT_APP_TIMEZONE,
          now: options.now ?? (() => new Date()),
        },
        options.apiToken,
      ),
    )
  }

  app.use(errorHandler)
  return app
}
