import {
  devEmptyTokenEnabled,
  loadEnv,
  requireApiTokenInProduction,
  requireDatabaseUrl,
} from './config/env.js'
import { createDb } from './db/client.js'
import { checkSchema, logSchemaStatus } from './db/schemaCheck.js'
import { createApp } from './http/app.js'
import { devBypassNoticeLine } from './http/auth.js'
import { consoleLogger } from './http/requestLog.js'

function start(): void {
  // Each of these names the variable only, never its value, and stops startup.
  const env = loadEnv()
  const apiToken = requireApiTokenInProduction(env)
  const { db, pool } = createDb(requireDatabaseUrl(env))

  const devEmptyToken = devEmptyTokenEnabled(env)
  if (devEmptyToken) {
    // Said every time, on stderr: the API is open on this machine.
    consoleLogger('warn', devBypassNoticeLine())
  }
  const app = createApp({
    db,
    apiToken,
    devEmptyToken,
    timeZone: env.APP_TIMEZONE,
  })
  const server = app.listen(env.PORT, env.HOST, () => {
    console.log(`Server listening on port ${env.PORT}`)
  })
  // Say once, at boot, if the database has not been migrated for this build.
  // Read-only, never blocks startup, and it never migrates anything.
  void checkSchema(db)
    .then((status) => logSchemaStatus(status, consoleLogger))
    .catch(() => undefined)

  const shutdown = () => {
    server.close(() => {
      void pool.end().finally(() => process.exit(0))
    })
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

try {
  start()
} catch (error) {
  // Only configuration messages (which name variables, not values) are shown.
  const known =
    error instanceof Error &&
    /^(Invalid environment variables|[A-Z_]+ is not set)/.test(error.message)
  console.error(
    known ? (error as Error).message : 'Startup failed (details hidden)',
  )
  process.exit(1)
}
