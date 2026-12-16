/**
 * The four scheduled jobs as real processes against the LOCAL test Postgres:
 * what each one prints and exits with under the active-runner guard.
 *
 * Each child gets a minimal environment of its own (never be/.env, never the
 * parent's variables), a throwaway database, and fake secrets. No Discord
 * webhook is set, so even a bug could not send an alert, and the Plaid client
 * is never reached: a skipped run stops before it is built.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { appSettings, jobRuns } from '../src/db/schema.js'
import { writeRunnerSetting } from '../src/jobs/runnerSetting.js'
import { testDatabaseUrl } from './testDb.js'
import { createThrowawayDb } from './throwawayDb.js'

const ROOT = join(import.meta.dirname, '..')
const TIME = '\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z'
const FAKE_KEY = Buffer.alloc(32, 7).toString('base64')
// Fake values that must never appear in any output.
const SECRETS = {
  PLAID_CLIENT_ID: 'SECRET_PLAID_ID',
  PLAID_SECRET: 'SECRET_PLAID_SECRET',
  PLAID_ENV: 'sandbox',
  TOKEN_ENCRYPTION_KEY: FAKE_KEY,
  BACKUP_ENCRYPTION_KEY: FAKE_KEY,
}

const JOBS = [
  { name: 'sync:all', file: 'scripts/syncAll.ts', failExit: 2 },
  {
    name: 'alerts:check-stale',
    file: 'scripts/alertsCheckStale.ts',
    // No database to check, and an empty backup folder raises backup_stale.
    failExit: 1,
  },
  { name: 'backup:db', file: 'scripts/backupDb.ts', failExit: 1 },
] as const

let withSetting: Awaited<ReturnType<typeof createThrowawayDb>>
let withoutTable: Awaited<ReturnType<typeof createThrowawayDb>>
let backupDir: string
// A path that does not exist, so backup:tokens can never read real token files
// (the default folder is never used by these tests).
let tokensDir: string

const urlFor = (name: string) => {
  const url = new URL(testDatabaseUrl())
  url.pathname = `/${name}`
  return url.toString()
}

beforeAll(async () => {
  withSetting = await createThrowawayDb('runnerjobs')
  withoutTable = await createThrowawayDb('runnernt')
  await withoutTable.db.execute(sql`drop table app_settings`)
  backupDir = mkdtempSync(join(tmpdir(), 'pfd-runner-test-'))
  tokensDir = join(backupDir, 'no-tokens-here')
})
afterAll(async () => {
  await withSetting?.drop()
  await withoutTable?.drop()
  if (backupDir) rmSync(backupDir, { recursive: true, force: true })
})

function runJob(
  file: string,
  env: Record<string, string>,
  args: string[] = [],
) {
  const base: Record<string, string> = {}
  for (const key of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP']) {
    const value = process.env[key]
    if (value !== undefined) base[key] = value
  }
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', join(ROOT, file), ...args],
    {
      cwd: ROOT,
      env: {
        ...base,
        ...SECRETS,
        BACKUP_DIR: backupDir,
        PLAID_TOKENS_DIR: tokensDir,
        ...env,
      },
      encoding: 'utf8',
      timeout: 60_000,
    },
  )
  const lines = (text: string) => text.split(/\r?\n/).filter((l) => l !== '')
  return {
    code: result.status,
    out: lines(result.stdout),
    err: lines(result.stderr),
    all: `${result.stdout}\n${result.stderr}`,
  }
}

const setRunner = (value: 'local' | 'container') =>
  writeRunnerSetting(withSetting.db, value)

describe.each(JOBS)('$name', ({ file, failExit }) => {
  const T = 90_000

  it(
    'is skipped when another runner is active: one line, exit 0, nothing written',
    async () => {
      for (const [identity, active] of [
        ['container', 'local'],
        ['local', 'container'],
      ] as const) {
        await setRunner(active)
        const r = runJob(file, {
          DATABASE_URL: urlFor(withSetting.name),
          JOBS_RUNNER_ID: identity,
        })
        expect(r.code, identity).toBe(0)
        expect(r.out).toHaveLength(1)
        expect(r.out[0]).toMatch(
          new RegExp(`^${TIME} jobs: skipped, active runner is ${active}$`),
        )
        expect(r.err).toEqual([])
        expect(r.all).not.toContain('SECRET')
      }
      // Nothing recorded and nothing else touched.
      expect(await withSetting.db.select().from(jobRuns)).toEqual([])
      expect(readdirSync(backupDir)).toEqual([])
    },
    T,
  )

  it(
    'with no setting row, container is skipped as if local were active',
    async () => {
      await withSetting.db.delete(appSettings)
      const r = runJob(file, {
        DATABASE_URL: urlFor(withSetting.name),
        JOBS_RUNNER_ID: 'container',
      })
      expect(r.code).toBe(0)
      expect(r.out).toHaveLength(1)
      expect(r.out[0]).toMatch(
        new RegExp(`^${TIME} jobs: skipped, active runner is local$`),
      )
      expect(r.err).toEqual([])
    },
    T,
  )

  it(
    'with the table missing, container is skipped with its fixed code',
    async () => {
      const r = runJob(file, {
        DATABASE_URL: urlFor(withoutTable.name),
        JOBS_RUNNER_ID: 'container',
      })
      expect(r.code).toBe(0)
      expect(r.out).toHaveLength(1)
      expect(r.out[0]).toMatch(
        new RegExp(
          `^${TIME} jobs: skipped, runner setting unavailable \\(runner_table_missing\\)$`,
        ),
      )
      expect(r.err).toEqual([])
      expect(r.all).not.toContain('SECRET')
    },
    T,
  )

  it.each(['local', 'container'])(
    'with no DATABASE_URL the %s identity still runs, and fails through the normal path',
    (identity) => {
      const r = runJob(file, { JOBS_RUNNER_ID: identity })
      expect(r.out[0]).toMatch(
        new RegExp(
          `^${TIME} jobs: runner setting unavailable \\(runner_unreadable\\), running as ${identity}$`,
        ),
      )
      expect(r.code).toBe(failExit)
      expect(r.all).not.toContain('SECRET')
      expect(readdirSync(backupDir)).toEqual([])
    },
    T,
  )

  it(
    '--force and JOBS_FORCE=1 bypass the guard and run the job',
    async () => {
      await setRunner('local')
      for (const [args, extra] of [
        [['--force'], {}],
        [[], { JOBS_FORCE: '1' }],
      ] as [string[], Record<string, string>][]) {
        // No DATABASE_URL for the job itself: it must get past the guard and
        // fail in its own setup, which proves the job body ran.
        const r = runJob(file, { JOBS_RUNNER_ID: 'container', ...extra }, args)
        expect(r.out[0]).toMatch(
          new RegExp(`^${TIME} jobs: guard bypassed \\(force\\)$`),
        )
        expect(r.all).not.toContain('jobs: skipped')
        expect(r.code).toBe(failExit)
        expect(readdirSync(backupDir)).toEqual([])
      }
    },
    T,
  )

  it(
    'a bad JOBS_RUNNER_ID does nothing: exit 2, one error line, no echo',
    () => {
      const r = runJob(file, {
        DATABASE_URL: urlFor(withSetting.name),
        JOBS_RUNNER_ID: 'SECRET_Container',
      })
      expect(r.code).toBe(2)
      expect(r.out).toEqual([])
      expect(r.err).toHaveLength(1)
      expect(r.err[0]).toMatch(
        new RegExp(
          `^${TIME} jobs: invalid JOBS_RUNNER_ID \\(use local or container\\)$`,
        ),
      )
      expect(r.all).not.toContain('SECRET')
    },
    T,
  )
})

describe('backup:tokens is exempt from the guard (its files live on the PC)', () => {
  const file = 'scripts/backupTokens.ts'

  it.each<Record<string, string>>([
    { JOBS_RUNNER_ID: 'container' },
    { JOBS_RUNNER_ID: 'local' },
    { JOBS_RUNNER_ID: 'SECRET_not_a_runner' },
    { JOBS_RUNNER_ID: 'container', JOBS_FORCE: '1' },
  ])(
    'runs its own body whatever the runner setting says: %j',
    async (extra) => {
      await writeRunnerSetting(withSetting.db, 'local')
      const r = runJob(file, {
        DATABASE_URL: urlFor(withSetting.name),
        ...extra,
      })
      // No guard line of any kind, and the job's own failure (the token
      // folder does not exist), which proves the body ran.
      expect(r.all).not.toContain('jobs:')
      expect(r.code).toBe(1)
      expect(r.all).not.toContain('SECRET')
      expect(readdirSync(backupDir)).toEqual([])
    },
    90_000,
  )
})
