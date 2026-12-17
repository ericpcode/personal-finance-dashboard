/**
 * The three database reads behind alerts:check-stale. Each returns one
 * timestamp pair or one number: no names, rows, or data.
 */
import { count, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { jobRuns, plaidItems } from '../db/schema.js'
import { SYNC_ALL_JOB } from '../jobs/jobRuns.js'
import { readOffsiteNewest } from '../jobs/offsiteState.js'
import type { StaleCheckDb } from './checkStale.js'

export function createStaleCheckDb(
  db: Pick<Database, 'select' | 'execute'>,
): StaleCheckDb {
  return {
    readOffsiteNewest: () => readOffsiteNewest(db),
    async readSyncRun() {
      const [row] = await db
        .select({
          createdAt: jobRuns.createdAt,
          lastSuccessAt: jobRuns.lastSuccessAt,
        })
        .from(jobRuns)
        .where(eq(jobRuns.job, SYNC_ALL_JOB))
      return row ?? null
    },
    async databaseSizeBytes() {
      const result = await db.execute<{ size: string }>(
        sql`select pg_database_size(current_database())::text as size`,
      )
      return BigInt(result.rows[0]?.size ?? '0')
    },
    async plaidItemCount() {
      const [row] = await db.select({ n: count() }).from(plaidItems)
      return row?.n ?? 0
    },
  }
}
