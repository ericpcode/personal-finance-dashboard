import { fileURLToPath } from 'node:url'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { createDb } from '../src/db/client.js'

/** Local docker-compose test Postgres. The credentials are fake and local-only. */
const DEFAULT_TEST_DATABASE_URL =
  'postgres://pfd_test:pfd_test_password@127.0.0.1:15432/pfd_test'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/**
 * Connect to the local test database and apply migrations. Uses
 * TEST_DATABASE_URL, never DATABASE_URL, and refuses non-local hosts so tests
 * can't touch Neon or real data.
 */
export async function setupTestDb() {
  const url = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL
  if (!LOCAL_HOSTS.has(new URL(url).hostname)) {
    throw new Error('TEST_DATABASE_URL must point at a local database')
  }

  const { db, pool } = createDb(url)
  try {
    await pool.query('select 1')
  } catch {
    await pool.end()
    throw new Error(
      'Local test Postgres is not reachable. Start Docker Desktop, then run ' +
        '`docker compose up -d test-db` from the repo root.',
    )
  }

  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)),
  })
  return { db, pool }
}
