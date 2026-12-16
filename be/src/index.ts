import {
  loadEnv,
  requireApiTokenInProduction,
  requireDatabaseUrl,
} from './config/env.js'
import { createDb } from './db/client.js'
import { createApp } from './http/app.js'

function start(): void {
  // Each of these names the variable only, never its value, and stops startup.
  const env = loadEnv()
  const apiToken = requireApiTokenInProduction(env)
  const { db, pool } = createDb(requireDatabaseUrl(env))

  const app = createApp({ db, apiToken, timeZone: env.APP_TIMEZONE })
  const server = app.listen(env.PORT, env.HOST, () => {
    console.log(`Server listening on port ${env.PORT}`)
  })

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
