/**
 * The "active runner" setting: which place may run the scheduled jobs.
 *
 * Two places can trigger the same jobs (Windows Task Scheduler tasks on the
 * owner's PC, which are "local", and a containerized jobs service, which is
 * "container"). The setting lives in app_settings under jobs_active_runner.
 * No row means "local", so the setup that existed before this table keeps
 * working unchanged.
 *
 * Reading never throws and never returns an error: a failure becomes one of
 * a few fixed kinds, because a driver error can carry connection details.
 */
import { eq } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { appSettings } from '../db/schema.js'
import { classifyError } from '../http/classify.js'

export const RUNNER_KEY = 'jobs_active_runner'
export const RUNNERS = ['local', 'container'] as const
export type Runner = (typeof RUNNERS)[number]

export const isRunner = (value: unknown): value is Runner =>
  value === 'local' || value === 'container'

/** What reading the setting found. */
export type RunnerSetting =
  | { kind: 'set'; runner: Runner }
  /** No row: the same as "local". */
  | { kind: 'unset' }
  /** The app_settings table doesn't exist yet (migration not applied). */
  | { kind: 'table_missing' }
  /** The database could not be reached or answered something unexpected. */
  | { kind: 'unreadable' }

/** A failed read or write, by fixed kind only. */
function failureKind(error: unknown): 'table_missing' | 'unreadable' {
  // 42P01: the table does not exist (migrations not applied yet).
  return classifyError(error).sqlstate === '42P01'
    ? 'table_missing'
    : 'unreadable'
}

export async function readRunnerSetting(
  db: Pick<Database, 'select'>,
): Promise<RunnerSetting> {
  try {
    const rows = await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, RUNNER_KEY))
    const row = rows[0]
    if (!row) return { kind: 'unset' }
    // The table's check constraint allows only these two words, so anything
    // else means the table was edited by hand: treat it as unreadable.
    return isRunner(row.value)
      ? { kind: 'set', runner: row.value }
      : { kind: 'unreadable' }
  } catch (error) {
    return { kind: failureKind(error) }
  }
}

/** Change the setting. Resolves to null on success, else a fixed kind. */
export async function writeRunnerSetting(
  db: Pick<Database, 'insert'>,
  runner: Runner,
  now: Date = new Date(),
): Promise<'table_missing' | 'unreadable' | null> {
  try {
    await db
      .insert(appSettings)
      .values({ key: RUNNER_KEY, value: runner, updatedAt: now })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: runner, updatedAt: now },
      })
    return null
  } catch (error) {
    return failureKind(error)
  }
}
