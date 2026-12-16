import { fileURLToPath } from 'node:url'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { createDb } from '../src/db/client.js'

/** Local docker-compose test Postgres. The credentials are fake and local-only. */
const DEFAULT_TEST_DATABASE_URL =
  'postgres://pfd_test:pfd_test_password@127.0.0.1:15432/pfd_test'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

const NOT_REACHABLE =
  'Local test Postgres is not reachable. Start Docker Desktop, then run ' +
  '`docker compose up -d test-db` from the repo root.'

/**
 * TEST_DATABASE_URL (never DATABASE_URL), or the docker-compose default.
 * Refuses non-local hosts so tests can't touch Neon or real data.
 */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL
  if (!LOCAL_HOSTS.has(new URL(url).hostname)) {
    throw new Error('TEST_DATABASE_URL must point at a local database')
  }
  return url
}

/**
 * Apply migrations to the test database. Called once, from globalSetup.ts,
 * before any test file runs: test files run in parallel workers, and
 * migrating from each of them raced on a fresh database (the second
 * CREATE TYPE failed). Returns false, without migrating, if the database
 * isn't reachable, so tests that need no database still run; DB tests then
 * fail in setupTestDb() with a clear message.
 */
export async function migrateTestDb(): Promise<boolean> {
  const { db, pool } = createDb(testDatabaseUrl())
  try {
    try {
      await pool.query('select 1')
    } catch {
      return false
    }
    await migrate(db, {
      migrationsFolder: fileURLToPath(
        new URL('../migrations', import.meta.url),
      ),
    })
    return true
  } finally {
    await pool.end()
  }
}

/**
 * Connect to the local test database. Migrations have already been applied
 * by globalSetup.ts; this never migrates.
 */
export async function setupTestDb() {
  const { db, pool } = createDb(testDatabaseUrl())
  try {
    await pool.query('select 1')
  } catch {
    await pool.end()
    throw new Error(NOT_REACHABLE)
  }
  return { db, pool }
}
