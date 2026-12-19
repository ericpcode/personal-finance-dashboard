import express, { type Express } from 'express'
import { DEFAULT_APP_TIMEZONE } from '../config/env.js'
import type { Db } from '../db/queries/run.js'
import { apiRouter } from '../routes/index.js'
import { errorHandler, notFoundHandler } from './errors.js'
import { consoleLogger, requestLogger, type Logger } from './requestLog.js'

export interface AppOptions {
  /** Without a database only /health is served. */
  db?: Db
  /** Bearer token for /api. Unset means /api is open (development only). */
  apiToken?: string
  /** Development only: see devEmptyTokenEnabled. Default off. */
  devEmptyToken?: boolean
  /** APP_TIMEZONE. */
  timeZone?: string
  /** Clock, for tests: the API's "today" and the request log's time. */
  now?: () => Date
  /** Where request log lines go. Defaults to the console. */
  log?: Logger
}

export function createApp(options: AppOptions = {}): Express {
  const app = express()
  app.disable('x-powered-by')
  // No body parser: nothing in this API accepts a request body.
  app.use(requestLogger(options.log ?? consoleLogger, options.now))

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
        { devEmptyToken: options.devEmptyToken },
      ),
    )
  }

  // Any other path (outside /api) gets the same JSON not_found, not Express's
  // default HTML page, which would repeat the path back.
  app.use(notFoundHandler)
  app.use(errorHandler)
  return app
}
