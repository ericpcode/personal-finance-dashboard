/**
 * Read or change which place runs the scheduled jobs. Run by the owner only:
 *
 *   npm run jobs:runner -- --show
 *   npm run jobs:runner -- --set local
 *   npm run jobs:runner -- --set container
 *
 * Prints only fixed text. See src/jobs/runnerCommand.ts and docs/DATABASE.md
 * ("Active runner").
 */
import { createDb } from '../src/db/client.js'
import { runnerCommand } from '../src/jobs/runnerCommand.js'

async function main(): Promise<number> {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error('DATABASE_URL is not set')
    return 2
  }
  const { db, pool } = createDb(url, { connectionTimeoutMillis: 30_000 })
  // An idle connection dropped by the server must not crash the run.
  pool.on('error', () => {})
  try {
    return await runnerCommand(process.argv.slice(2), db, (line) =>
      console.log(line),
    )
  } finally {
    await pool.end().catch(() => {})
  }
}

main().then(
  (code) => {
    process.exitCode = code
  },
  () => {
    // Never print the error itself: it can carry secrets.
    console.error('jobs:runner failed unexpectedly (details hidden)')
    process.exitCode = 1
  },
)
