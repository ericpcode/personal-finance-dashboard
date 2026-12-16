/**
 * The scheduled jobs' guard: a run goes ahead only if this run's identity is
 * the active runner (see runnerSetting.ts).
 *
 * Identity: JOBS_RUNNER_ID, "local" or "container", default "local" (what the
 * Windows tasks are). Anything else is a configuration error and the run does
 * nothing (exit 2), so a typo can never quietly act as "local".
 *
 * A run that is skipped prints one fixed line and exits 0. It does nothing
 * else: no job_runs row, no alert, no Plaid call, no backup, no Discord. This
 * module is called before the job builds anything that could.
 *
 * When the setting can't be read:
 * - the table is missing, or there is no row: "local" runs as it always has,
 *   "container" skips;
 * - the database can't be reached (or no DATABASE_URL): BOTH run. A job that
 *   can't reach the database must fail through its normal alert path, not
 *   skip silently during an outage.
 *
 * --force (or JOBS_FORCE=1) bypasses the guard, without reading anything.
 *
 * Every line is fixed text or one of the two runner words. Nothing from an
 * error, an environment variable's value, or the database URL is printed.
 */
import { createDb } from '../db/client.js'
import { isRunner, readRunnerSetting } from './runnerSetting.js'
import type { Runner, RunnerSetting } from './runnerSetting.js'

export const INVALID_RUNNER_ID_LINE =
  'jobs: invalid JOBS_RUNNER_ID (use local or container)'
export const FORCE_LINE = 'jobs: guard bypassed (force)'

/** This run's identity, or null when JOBS_RUNNER_ID is set to anything else. */
export function runnerIdFrom(env: NodeJS.ProcessEnv): Runner | null {
  const raw = env.JOBS_RUNNER_ID
  if (raw === undefined || raw === '') return 'local'
  return isRunner(raw) ? raw : null
}

/** --force on the command line, or JOBS_FORCE=1. */
export function wantsForce(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): boolean {
  return args.includes('--force') || env.JOBS_FORCE === '1'
}

/** The arguments without --force, for each script's own argument checks. */
export const withoutForce = (args: readonly string[]): string[] =>
  args.filter((arg) => arg !== '--force')

export interface Decision {
  run: boolean
  /** Printed when there is one. Fixed text only. */
  line?: string
}

/** What this identity should do, given what reading the setting found. */
export function decide(identity: Runner, setting: RunnerSetting): Decision {
  switch (setting.kind) {
    case 'set':
      return setting.runner === identity
        ? { run: true }
        : {
            run: false,
            line: `jobs: skipped, active runner is ${setting.runner}`,
          }
    case 'unset':
      // No row means "local".
      return identity === 'local'
        ? { run: true }
        : { run: false, line: 'jobs: skipped, active runner is local' }
    case 'table_missing':
      return identity === 'local'
        ? {
            run: true,
            line: 'jobs: runner setting unavailable (runner_table_missing), running as local',
          }
        : {
            run: false,
            line: 'jobs: skipped, runner setting unavailable (runner_table_missing)',
          }
    case 'unreadable':
      // Both run: a job that can't reach the database must fail loudly.
      return {
        run: true,
        line: `jobs: runner setting unavailable (runner_unreadable), running as ${identity}`,
      }
  }
}

/**
 * Read the setting over a short connection of its own (so the guard doesn't
 * depend on any job's setup). Never throws.
 */
export async function readSettingFromEnv(
  env: NodeJS.ProcessEnv,
): Promise<RunnerSetting> {
  const url = env.DATABASE_URL
  if (!url) return { kind: 'unreadable' }
  let handle: ReturnType<typeof createDb> | undefined
  try {
    handle = createDb(url, {
      connectionTimeoutMillis: 10_000,
      query_timeout: 10_000,
    })
    // An idle connection dropped by the server must not crash the run.
    handle.pool.on('error', () => {})
    return await readRunnerSetting(handle.db)
  } catch {
    return { kind: 'unreadable' }
  } finally {
    await handle?.pool.end().catch(() => {})
  }
}

export interface GuardOptions {
  /** Prints a line (the jobs pass their timestamped logger). */
  log: (line: string) => void
  /** Prints an error line. Defaults to log. */
  logError?: (line: string) => void
  /** Defaults to process.env. */
  env?: NodeJS.ProcessEnv
  /** Defaults to process.argv.slice(2). */
  args?: readonly string[]
  /** For tests. Defaults to reading the database named by DATABASE_URL. */
  read?: () => Promise<RunnerSetting>
}

/**
 * Run `job` only if the guard allows it. Returns the job's exit code; a
 * skipped run returns 0 without calling the job, and an invalid
 * JOBS_RUNNER_ID returns 2 without calling it.
 */
export async function runGuarded(
  job: () => Promise<number>,
  options: GuardOptions,
): Promise<number> {
  const env = options.env ?? process.env
  const args = options.args ?? process.argv.slice(2)

  if (wantsForce(args, env)) {
    options.log(FORCE_LINE)
    return job()
  }
  const identity = runnerIdFrom(env)
  if (identity === null) {
    ;(options.logError ?? options.log)(INVALID_RUNNER_ID_LINE)
    return 2
  }
  const setting = await (options.read ?? (() => readSettingFromEnv(env)))()
  const decision = decide(identity, setting)
  if (decision.line) options.log(decision.line)
  return decision.run ? job() : 0
}
