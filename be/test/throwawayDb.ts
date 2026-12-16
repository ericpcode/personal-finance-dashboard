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
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)),
  })

  return {
    db,
    pool,
    name,
    async drop() {
      await pool.end()
      await admin.pool.query(`drop database if exists ${name} with (force)`)
      await admin.pool.end()
    },
  }
}
