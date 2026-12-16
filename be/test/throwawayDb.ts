import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { createDb } from '../src/db/client.js'
import { testDatabaseUrl } from './testDb.js'

/**
 * A fresh, migrated database on the LOCAL test Postgres, named
 * pfd_test_<prefix>_<random>. Aggregate endpoints add up every row in a
 * database, and other test files share pfd_test, so API tests get their own.
 * testDatabaseUrl() refuses non-local hosts, so this can't reach Neon.
 */
export async function createThrowawayDb(prefix = 'api') {
  if (!/^[a-z]+$/.test(prefix))
    throw new Error('prefix must be lowercase letters')
  const base = testDatabaseUrl()
  const name = `pfd_test_${prefix}_${randomBytes(5).toString('hex')}`
  const admin = createDb(base)
  try {
    await admin.pool.query('select 1')
  } catch {
    await admin.pool.end()
    throw new Error(
      'Local test Postgres is not reachable. Start Docker Desktop, then run `docker compose up -d test-db` from the repo root.',
    )
  }
  // The name is ours (letters, digits, underscores), never user input.
  await admin.pool.query(`create database ${name}`)

  const url = new URL(base)
  url.pathname = `/${name}`
  const { db, pool } = createDb(url.toString())
  // A backend that closes while the database is being dropped makes its
  // client emit 'error'. Nothing listens for that on a client that is already
  // ending, and an unhandled 'error' fails the whole test run. It is expected
  // during teardown; real query failures still reject their own promises.
  pool.on('connect', (client) => client.on('error', () => {}))
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)),
  })

  return {
    db,
    pool,
    name,
    async drop() {
      await pool.end()
      // pool.end() can resolve before the server has finished closing the
      // connections. Wait until none are left, so the DROP never has to kill
      // one that is still closing (that raced and failed CI intermittently).
      await waitForNoConnections(admin.pool, name)
      await admin.pool.query(`drop database if exists ${name} with (force)`)
      await admin.pool.end()
    },
  }
}

/** Poll until the server shows no connections to `database` (about 5 s at most). */
async function waitForNoConnections(
  admin: ReturnType<typeof createDb>['pool'],
  database: string,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const { rows } = await admin.query<{ n: number }>(
      'select count(*)::int as n from pg_stat_activity where datname = $1',
      [database],
    )
    if (rows[0]?.n === 0) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  // Still connected after the wait: the forced drop below handles it.
}
