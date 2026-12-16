/**
 * job_runs against real Postgres: recording is best effort, and the
 * staleness check's reads work. All data is fake; the database is throwaway.
 */
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createStaleCheckDb } from '../src/alerts/staleDb.js'
import { jobRuns } from '../src/db/schema.js'
import {
  createJobRunRecorder,
  isSuccessfulExit,
  SYNC_ALL_JOB,
} from '../src/jobs/jobRuns.js'
import { createThrowawayDb } from './throwawayDb.js'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>
beforeAll(async () => {
  ctx = await createThrowawayDb('jobruns')
})
afterAll(async () => {
  await ctx?.drop()
})

const row = async () =>
  (await ctx.db.select().from(jobRuns).where(eq(jobRuns.job, SYNC_ALL_JOB)))[0]

const T1 = new Date('2026-12-14T06:00:00Z')
const T2 = new Date('2026-12-15T06:00:00Z')
const T3 = new Date('2026-12-16T06:00:00Z')

describe('createJobRunRecorder', () => {
  it('records the first attempt without a success', async () => {
    const recorder = createJobRunRecorder(ctx.db)
    expect(await recorder.attempt(T1)).toBeNull()
    const r = await row()
    expect(r?.lastAttemptAt).toEqual(T1)
    expect(r?.lastSuccessAt).toBeNull()
    expect(r?.lastExitCode).toBeNull()
    expect(r?.createdAt).toBeInstanceOf(Date)
  })

  it.each([0, 1])('exit %i counts as a success', async (code) => {
    const recorder = createJobRunRecorder(ctx.db)
    await recorder.attempt(T2)
    expect(await recorder.finish(code, T2)).toBeNull()
    const r = await row()
    expect(r?.lastSuccessAt).toEqual(T2)
    expect(r?.lastExitCode).toBe(code)
  })

  it('exit 2 does not move the last success, and keeps the first-attempt time', async () => {
    const recorder = createJobRunRecorder(ctx.db)
    const before = await row()
    await recorder.attempt(T3)
    await recorder.finish(2, T3)
    const r = await row()
    expect(r?.lastAttemptAt).toEqual(T3)
    expect(r?.lastExitCode).toBe(2)
    expect(r?.lastSuccessAt).toEqual(before?.lastSuccessAt)
    expect(r?.createdAt).toEqual(before?.createdAt)
  })

  it('only exit 0 and 1 are successes', () => {
    expect([0, 1, 2, 3, 255].map(isSuccessfulExit)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ])
  })

  it('finish with no row does nothing and does not fail', async () => {
    await ctx.db.delete(jobRuns)
    expect(await createJobRunRecorder(ctx.db).finish(0, T3)).toBeNull()
    expect(await row()).toBeUndefined()
  })

  it('the table is keyed by job name, with a name check', async () => {
    await expect(
      ctx.pool.query(
        "insert into job_runs (job, last_attempt_at) values ('Bad Name!', now())",
      ),
    ).rejects.toThrow()
  })
})

describe('best effort', () => {
  it('returns job_runs_failed, never throws, when the connection is gone', async () => {
    const other = await createThrowawayDb('jobrunsdown')
    const recorder = createJobRunRecorder(other.db)
    await other.pool.end()
    expect(await recorder.attempt(T1)).toBe('job_runs_failed')
    expect(await recorder.finish(0, T1)).toBe('job_runs_failed')
    await other.drop().catch(() => undefined)
  })

  it('returns job_runs_missing, never throws, when the table does not exist', async () => {
    const other = await createThrowawayDb('jobrunsmissing')
    try {
      await other.pool.query('drop table job_runs')
      const recorder = createJobRunRecorder(other.db)
      expect(await recorder.attempt(T1)).toBe('job_runs_missing')
      expect(await recorder.finish(0, T1)).toBe('job_runs_missing')
    } finally {
      await other.drop()
    }
  })
})

describe('createStaleCheckDb', () => {
  it('reads the sync run row, or null when there is none', async () => {
    const db = createStaleCheckDb(ctx.db)
    expect(await db.readSyncRun()).toBeNull()
    const recorder = createJobRunRecorder(ctx.db)
    await recorder.attempt(T1)
    await recorder.finish(0, T2)
    const found = await db.readSyncRun()
    expect(found?.lastSuccessAt).toEqual(T2)
    expect(found?.createdAt).toBeInstanceOf(Date)
  })

  it('reads the database size as a positive number of bytes', async () => {
    const bytes = await createStaleCheckDb(ctx.db).databaseSizeBytes()
    expect(typeof bytes).toBe('bigint')
    expect(bytes > 0n).toBe(true)
  })

  it('counts Plaid items', async () => {
    expect(await createStaleCheckDb(ctx.db).plaidItemCount()).toBe(0)
  })
})
