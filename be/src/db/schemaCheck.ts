/**
 * Startup check: is the database's schema up to date with the migrations in
 * this build? A new build running against a database that has not been
 * migrated yet fails every query that touches the new columns, so this says
 * so once, at boot, in plain words. It only reads, and it never migrates:
 * the owner runs `npm run db:migrate`.
 *
 * It compares timestamps, the same way drizzle's migrator does: a migration
 * is pending if the journal's `when` is newer than the newest `created_at`
 * recorded in drizzle.__drizzle_migrations.
 */
import { readFile } from 'node:fs/promises'
import { sql } from 'drizzle-orm'
import { classifyError } from '../http/classify.js'
import { formatLine, type Logger } from '../http/requestLog.js'
import type { Db } from './queries/run.js'

export type SchemaStatus =
  | { state: 'up_to_date' }
  | { state: 'behind'; pending: number }
  /** The drizzle bookkeeping table does not exist: nothing was ever migrated. */
  | { state: 'not_migrated' }
  | {
      state: 'unknown'
      reason: 'journal_unreadable' | 'database_unavailable' | 'query_failed'
    }

/**
 * The journal drizzle-kit writes. From src/db, ../../migrations is the
 * project's migrations folder. In the image the code is at dist/src/db and
 * the Dockerfile puts the folder at dist/migrations, so the same path works.
 */
export const DEFAULT_JOURNAL = new URL(
  '../../migrations/meta/_journal.json',
  import.meta.url,
)

async function journalTimes(journal: URL): Promise<bigint[] | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(journal, 'utf8'))
    const entries = (parsed as { entries?: unknown }).entries
    if (!Array.isArray(entries)) return null
    return entries.map((e: { when?: unknown }) => {
      if (typeof e.when !== 'number') throw new Error('bad journal')
      return BigInt(e.when)
    })
  } catch {
    return null
  }
}

export async function checkSchema(
  db: Db,
  journal: URL = DEFAULT_JOURNAL,
): Promise<SchemaStatus> {
  const times = await journalTimes(journal)
  if (!times) return { state: 'unknown', reason: 'journal_unreadable' }
  try {
    // created_at is a bigint of milliseconds; text avoids a lossy number.
    const result = await db.execute<{ last: string | null }>(
      sql`select max(created_at)::text as last from drizzle.__drizzle_migrations`,
    )
    const last = result.rows[0]?.last
    const applied = last == null ? null : BigInt(last)
    const pending = times.filter((t) => applied === null || t > applied).length
    return pending === 0
      ? { state: 'up_to_date' }
      : { state: 'behind', pending }
  } catch (error) {
    const { sqlstate, reason } = classifyError(error)
    // 42P01 (no such table) or 3F000 (no such schema): never migrated.
    if (sqlstate === '42P01' || sqlstate === '3F000') {
      return { state: 'not_migrated' }
    }
    return {
      state: 'unknown',
      reason:
        reason === 'database_unavailable'
          ? 'database_unavailable'
          : 'query_failed',
    }
  }
}

/** One fixed-text line for the result. Nothing from the database is in it. */
export function logSchemaStatus(status: SchemaStatus, log: Logger): void {
  switch (status.state) {
    case 'up_to_date':
      log('info', formatLine({ event: 'startup_schema', state: 'up_to_date' }))
      return
    case 'behind':
      log(
        'error',
        formatLine({
          event: 'startup_schema',
          state: 'behind',
          pending: status.pending,
          hint: 'the database schema is behind this build: run npm run db:migrate',
        }),
      )
      return
    case 'not_migrated':
      log(
        'error',
        formatLine({
          event: 'startup_schema',
          state: 'not_migrated',
          hint: 'the database has no migrations applied: run npm run db:migrate',
        }),
      )
      return
    case 'unknown':
      log(
        'warn',
        formatLine({
          event: 'startup_schema',
          state: 'unknown',
          reason: status.reason,
          hint: 'could not check the schema version',
        }),
      )
  }
}
