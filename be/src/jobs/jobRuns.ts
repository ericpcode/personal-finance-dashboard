/**
 * Records when sync:all last ran and last succeeded (the job_runs table), so
 * alerts:check-stale can notice a sync that stopped working.
 *
 * BEST EFFORT: recording never fails or changes a sync. A missing table (the
 * migration was not applied yet), a dropped connection, or any other error
 * is swallowed and reported as a short fixed code, never as the error itself.
 * Only timestamps and the exit code are stored.
 */
import { eq } from 'drizzle-orm'
import { classifyError } from '../http/classify.js'
import type { Database } from '../db/client.js'
import { jobRuns } from '../db/schema.js'

export const SYNC_ALL_JOB = 'sync_all'

/** Why a run was not recorded. Fixed codes only. */
export type JobRunCode = 'job_runs_missing' | 'job_runs_failed'

export interface JobRunRecorder {
  /** A run started. Resolves to a code if it could not be recorded. */
  attempt(now: Date): Promise<JobRunCode | null>
  /** A run ended with this exit code. Never throws. */
  finish(exitCode: number, now: Date): Promise<JobRunCode | null>
}

/** A run counts as successful when something synced: exit 0 or 1. */
export function isSuccessfulExit(exitCode: number): boolean {
  return exitCode === 0 || exitCode === 1
}

function codeFor(error: unknown): JobRunCode {
  // 42P01: the table does not exist (migrations not applied yet).
  return classifyError(error).sqlstate === '42P01'
    ? 'job_runs_missing'
    : 'job_runs_failed'
}

export function createJobRunRecorder(
  db: Pick<Database, 'insert' | 'update'>,
  job: string = SYNC_ALL_JOB,
): JobRunRecorder {
  return {
    async attempt(now) {
      try {
        await db
          .insert(jobRuns)
          .values({ job, lastAttemptAt: now })
          .onConflictDoUpdate({
            target: jobRuns.job,
            set: { lastAttemptAt: now },
          })
        return null
      } catch (error) {
        return codeFor(error)
      }
    },
    async finish(exitCode, now) {
      try {
        await db
          .update(jobRuns)
          .set({
            lastExitCode: exitCode,
            ...(isSuccessfulExit(exitCode) ? { lastSuccessAt: now } : {}),
          })
          .where(eq(jobRuns.job, job))
        return null
      } catch (error) {
        return codeFor(error)
      }
    },
  }
}
