import type { Db } from '../db/queries/run.js'

/** What the routes need. The routes themselves stay thin: validate, call a query function, send. */
export interface RouteContext {
  db: Db
  /** APP_TIMEZONE: decides what "today" and "this month" mean. */
  timeZone: string
  /** Clock, for tests. */
  now: () => Date
}
