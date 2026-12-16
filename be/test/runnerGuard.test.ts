/**
 * The active-runner guard, without a database: every combination of identity
 * and setting, --force, the exit codes, that a skipped run does nothing, and
 * that only fixed text is ever printed. All values are fake.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAlerter } from '../src/alerts/alerter.js'
import { readAlertConfig } from '../src/alerts/config.js'
import {
  decide,
  FORCE_LINE,
  INVALID_RUNNER_ID_LINE,
  readSettingFromEnv,
  runGuarded,
  runnerIdFrom,
  wantsForce,
  withoutForce,
} from '../src/jobs/runnerGuard.js'
import type { Runner, RunnerSetting } from '../src/jobs/runnerSetting.js'
import { runGuardedCli } from '../scripts/backup/cli.js'

const WEBHOOK = 'https://discord.com/api/webhooks/111/fake-token-SECRET_TOKEN'
const STAMP = '2026-12-16T20:21:31.950Z'
const FIXED = () => new Date(STAMP)

afterEach(() => {
  vi.restoreAllMocks()
  process.exitCode = undefined
})

const MISSING =
  'jobs: runner setting unavailable (runner_table_missing), running as local'
const SKIP_MISSING =
  'jobs: skipped, runner setting unavailable (runner_table_missing)'
const unreadable = (who: Runner) =>
  `jobs: runner setting unavailable (runner_unreadable), running as ${who}`

describe('decide: every identity and setting', () => {
  const set = (runner: Runner): RunnerSetting => ({ kind: 'set', runner })
  const cases: [Runner, RunnerSetting, boolean, string | undefined][] = [
    // identity, what was read, runs?, the one line printed
    ['local', set('local'), true, undefined],
    [
      'local',
      set('container'),
      false,
      'jobs: skipped, active runner is container',
    ],
    ['local', { kind: 'unset' }, true, undefined],
    ['local', { kind: 'table_missing' }, true, MISSING],
    ['local', { kind: 'unreadable' }, true, unreadable('local')],
    ['container', set('container'), true, undefined],
    ['container', set('local'), false, 'jobs: skipped, active runner is local'],
    [
      'container',
      { kind: 'unset' },
      false,
      'jobs: skipped, active runner is local',
    ],
    ['container', { kind: 'table_missing' }, false, SKIP_MISSING],
    ['container', { kind: 'unreadable' }, true, unreadable('container')],
  ]
  it.each(cases)('%s with %j -> run=%s', (identity, setting, run, line) => {
    expect(decide(identity, setting)).toEqual(
      line === undefined ? { run } : { run, line },
    )
  })

  it('covers every identity and every kind of setting', () => {
    // 2 identities x (2 set values + 3 other kinds)
    expect(cases).toHaveLength(10)
  })
})

describe('identity and force', () => {
  it('defaults to local, accepts the two words, and rejects anything else', () => {
    expect(runnerIdFrom({})).toBe('local')
    expect(runnerIdFrom({ JOBS_RUNNER_ID: '' })).toBe('local')
    expect(runnerIdFrom({ JOBS_RUNNER_ID: 'local' })).toBe('local')
    expect(runnerIdFrom({ JOBS_RUNNER_ID: 'container' })).toBe('container')
    for (const bad of ['Container', 'LOCAL', ' local', 'prod', 'local ', '1']) {
      expect(runnerIdFrom({ JOBS_RUNNER_ID: bad }), bad).toBeNull()
    }
  })

  it('force is --force or JOBS_FORCE=1, nothing else', () => {
    expect(wantsForce([], {})).toBe(false)
    expect(wantsForce(['--force'], {})).toBe(true)
    expect(wantsForce(['--keep', '3', '--force'], {})).toBe(true)
    expect(wantsForce([], { JOBS_FORCE: '1' })).toBe(true)
    for (const v of ['0', 'true', 'yes', '', ' 1']) {
      expect(wantsForce([], { JOBS_FORCE: v }), v).toBe(false)
    }
    expect(wantsForce(['--forced', '-f', 'force'], {})).toBe(false)
  })

  it('withoutForce drops only --force', () => {
    expect(withoutForce(['--force'])).toEqual([])
    expect(withoutForce(['--keep', '3', '--force'])).toEqual(['--keep', '3'])
    expect(withoutForce(['--bogus'])).toEqual(['--bogus'])
  })
})

describe('runGuarded', () => {
  function harness(
    setting: RunnerSetting,
    env: NodeJS.ProcessEnv,
    args: string[] = [],
    exit = 0,
  ) {
    const lines: string[] = []
    const errors: string[] = []
    const job = vi.fn(async () => exit)
    const read = vi.fn(async () => setting)
    const run = () =>
      runGuarded(job, {
        log: (l) => lines.push(l),
        logError: (l) => errors.push(l),
        env,
        args,
        read,
      })
    return { lines, errors, job, read, run }
  }

  it('a match runs the job, prints nothing, and passes its exit code on', async () => {
    const h = harness({ kind: 'set', runner: 'local' }, {}, [], 1)
    expect(await h.run()).toBe(1)
    expect(h.job).toHaveBeenCalledTimes(1)
    expect(h.lines).toEqual([])
  })

  it('a skip prints one fixed line, exits 0, and never calls the job', async () => {
    const h = harness(
      { kind: 'set', runner: 'local' },
      { JOBS_RUNNER_ID: 'container' },
      [],
      1,
    )
    expect(await h.run()).toBe(0)
    expect(h.job).not.toHaveBeenCalled()
    expect(h.lines).toEqual(['jobs: skipped, active runner is local'])
    expect(h.errors).toEqual([])
  })

  it('an unreadable setting runs both identities and prints the fixed code', async () => {
    for (const who of ['local', 'container'] as const) {
      const h = harness({ kind: 'unreadable' }, { JOBS_RUNNER_ID: who }, [], 2)
      expect(await h.run(), who).toBe(2)
      expect(h.job).toHaveBeenCalledTimes(1)
      expect(h.lines).toEqual([unreadable(who)])
    }
  })

  it('a missing table runs local and skips container', async () => {
    const local = harness({ kind: 'table_missing' }, {})
    expect(await local.run()).toBe(0)
    expect(local.job).toHaveBeenCalledTimes(1)
    expect(local.lines).toEqual([MISSING])

    const container = harness(
      { kind: 'table_missing' },
      { JOBS_RUNNER_ID: 'container' },
    )
    expect(await container.run()).toBe(0)
    expect(container.job).not.toHaveBeenCalled()
    expect(container.lines).toEqual([SKIP_MISSING])
  })

  it('--force and JOBS_FORCE=1 run the job without reading the setting', async () => {
    for (const [args, env] of [
      [['--force'], { JOBS_RUNNER_ID: 'container' }],
      [[], { JOBS_RUNNER_ID: 'container', JOBS_FORCE: '1' }],
      [['--force'], { JOBS_RUNNER_ID: 'not-a-runner' }],
    ] as [string[], NodeJS.ProcessEnv][]) {
      const h = harness({ kind: 'set', runner: 'local' }, env, args, 1)
      expect(await h.run()).toBe(1)
      expect(h.job).toHaveBeenCalledTimes(1)
      expect(h.read).not.toHaveBeenCalled()
      expect(h.lines).toEqual([FORCE_LINE])
    }
  })

  it('an invalid JOBS_RUNNER_ID exits 2, does nothing, and never echoes the value', async () => {
    const h = harness(
      { kind: 'set', runner: 'local' },
      { JOBS_RUNNER_ID: 'SECRET_RUNNER_ID' },
    )
    expect(await h.run()).toBe(2)
    expect(h.job).not.toHaveBeenCalled()
    expect(h.read).not.toHaveBeenCalled()
    expect(h.errors).toEqual([INVALID_RUNNER_ID_LINE])
    expect(JSON.stringify([h.lines, h.errors])).not.toContain('SECRET')
  })
})

describe('readSettingFromEnv', () => {
  it('no DATABASE_URL is unreadable', async () => {
    expect(await readSettingFromEnv({})).toEqual({ kind: 'unreadable' })
    expect(await readSettingFromEnv({ DATABASE_URL: '' })).toEqual({
      kind: 'unreadable',
    })
  })

  it('an unreachable or malformed URL is unreadable, quickly, and prints nothing', async () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {})
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const url of [
      'postgres://user:SECRET_PW@127.0.0.1:1/SECRET_DB',
      'not a url SECRET_PW',
    ]) {
      expect(await readSettingFromEnv({ DATABASE_URL: url }), url).toEqual({
        kind: 'unreadable',
      })
    }
    expect(JSON.stringify([out.mock.calls, err.mock.calls])).not.toContain(
      'SECRET',
    )
  })
})

describe('runGuardedCli (the backups): a skipped or refused run can never alert', () => {
  function setup(guard: {
    env: NodeJS.ProcessEnv
    args?: string[]
    read: () => Promise<RunnerSetting>
  }) {
    const bodies: string[] = []
    const logs: string[] = []
    const alerter = createAlerter({
      config: readAlertConfig({ DISCORD_WEBHOOK_URL: WEBHOOK }),
      log: (l) => logs.push(l),
      send: {
        fetch: async (_url, init) => {
          bodies.push(String(init?.body))
          return new Response(null, { status: 204 })
        },
      },
    })
    const out = vi.spyOn(console, 'log').mockImplementation(() => {})
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const main = vi.fn(async (): Promise<number> => {
      throw new Error('pg_dump: SECRET_ERROR_TEXT')
    })
    const run = () =>
      runGuardedCli(main, 'Database backup failed (details hidden)', {
        alertId: 'backup_db_failed',
        alerter,
        now: FIXED,
        guard: { args: [], ...guard },
      })
    return { bodies, logs, out, err, main, run }
  }

  it('skipped: exit 0, one stamped line, main not called, no alert', async () => {
    const h = setup({
      env: { JOBS_RUNNER_ID: 'container' },
      read: async () => ({ kind: 'set', runner: 'local' }),
    })
    await h.run()
    expect(process.exitCode).toBe(0)
    expect(h.main).not.toHaveBeenCalled()
    expect(h.out.mock.calls).toEqual([
      [`${STAMP} jobs: skipped, active runner is local`],
    ])
    expect(h.err).not.toHaveBeenCalled()
    expect(h.bodies).toEqual([])
    expect(h.logs).toEqual([])
  })

  it('a bad JOBS_RUNNER_ID: exit 2, main not called, no alert', async () => {
    const h = setup({
      env: { JOBS_RUNNER_ID: 'SECRET_RUNNER' },
      read: async () => ({ kind: 'set', runner: 'local' }),
    })
    await h.run()
    expect(process.exitCode).toBe(2)
    expect(h.main).not.toHaveBeenCalled()
    expect(h.err.mock.calls).toEqual([[`${STAMP} ${INVALID_RUNNER_ID_LINE}`]])
    expect(h.bodies).toEqual([])
    expect(JSON.stringify([h.out.mock.calls, h.err.mock.calls])).not.toContain(
      'SECRET',
    )
  })

  it.each(['local', 'container'] as const)(
    'unreadable setting, %s identity: the job runs, fails, and alerts as usual',
    async (who) => {
      const h = setup({
        env: { JOBS_RUNNER_ID: who },
        read: async () => ({ kind: 'unreadable' }),
      })
      await h.run()
      expect(h.main).toHaveBeenCalledTimes(1)
      expect(process.exitCode).toBe(1)
      expect(h.bodies).toHaveLength(1)
      expect(h.bodies[0]).toContain('[P2] Database backup failed')
      expect(h.out.mock.calls[0]).toEqual([`${STAMP} ${unreadable(who)}`])
      expect(h.err).toHaveBeenCalledWith(
        `${STAMP} Database backup failed (details hidden)`,
      )
      expect(
        JSON.stringify([h.out.mock.calls, h.err.mock.calls, h.bodies]),
      ).not.toContain('SECRET')
    },
  )

  it('--force runs the job even when another runner is active', async () => {
    const read = vi.fn(async (): Promise<RunnerSetting> => ({
      kind: 'set',
      runner: 'local',
    }))
    const h = setup({
      env: { JOBS_RUNNER_ID: 'container' },
      args: ['--force'],
      read,
    })
    await h.run()
    expect(read).not.toHaveBeenCalled()
    expect(h.main).toHaveBeenCalledTimes(1)
    expect(h.out.mock.calls[0]).toEqual([`${STAMP} ${FORCE_LINE}`])
  })
})

describe('which scripts are guarded (source check)', () => {
  const read = (path: string) =>
    readFileSync(join(import.meta.dirname, '..', path), 'utf8')

  it.each(['scripts/syncAll.ts', 'scripts/alertsCheckStale.ts'])(
    '%s starts main only through runGuarded',
    (file) => {
      const source = read(file)
      expect(source).toMatch(/^runGuarded\(main, /m)
      // A bare main() call would run the job without asking the guard.
      expect(source).not.toMatch(/^main\(\)/m)
    },
  )

  it('scripts/backupDb.ts starts main only through runGuardedCli', () => {
    const source = read('scripts/backupDb.ts')
    expect(source).toMatch(/^void runGuardedCli\(main, /m)
    expect(source).not.toMatch(/\brunCli\(/)
  })

  it('scripts/backupTokens.ts is exempt: the token files live on the PC', () => {
    // It must not ask the guard, so it runs whatever the active runner is.
    const source = read('scripts/backupTokens.ts')
    expect(source).not.toMatch(/^import .*runnerGuard/m)
    expect(source).not.toMatch(/\brunGuarded(Cli)?\(/)
  })

  it.each([
    'scripts/syncPlaid.ts',
    'scripts/classify.ts',
    'scripts/importPlaidTokens.ts',
    'scripts/alertsTest.ts',
    'scripts/restoreCheck.ts',
    'scripts/restoreTokens.ts',
    'scripts/jobsRunner.ts',
  ])('%s (run by hand) is not guarded', (file) => {
    expect(read(file)).not.toMatch(/runnerGuard|runGuarded/)
  })
})
