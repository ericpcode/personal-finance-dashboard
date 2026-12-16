/**
 * Vitest global setup: runs once in the main process before any test file.
 * Migrates the local test database here, so parallel test files never run
 * migrations at the same time. See migrateTestDb() in testDb.ts.
 */
import { migrateTestDb } from './testDb.js'

export default async function setup(): Promise<void> {
  const migrated = await migrateTestDb()
  if (!migrated) {
    console.warn(
      'Test database not reachable: skipped migrations. Tests that need the database will fail.',
    )
  }
}
