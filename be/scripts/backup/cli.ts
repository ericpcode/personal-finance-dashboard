/**
 * Shared entry-point wrapper for the backup and restore scripts. Prints only
 * error messages known to be free of secrets; anything else gets a fixed
 * message, since driver, docker, and parse errors can carry values.
 *
 * A script can name an alert to raise when it fails. The alert is raised for
 * any failure, including one before the real work starts (a bad setting, a
 * missing key, Docker not running), because it is built from process.env on
 * its own rather than from the script's validated settings.
 */
import { type Alerter, createAlerterFromEnv } from '../../src/alerts/alerter.js'
import type { AlertId } from '../../src/alerts/catalog.js'
import { runGuarded, type GuardOptions } from '../../src/jobs/runnerGuard.js'
import {
  stampedError,
  stampedLog,
  type Clock,
} from '../../src/logging/timestamp.js'
import { BackupCryptoError } from '../../src/security/fileCrypto.js'
import { SafeError } from '../plaidTokenLoader.js'

const ENV_MESSAGE =
  /^(Invalid environment variables|[A-Z_]+ is not set|[A-Z_]+ must )/

/** The message to print for an error: its own if safe, else a fixed one. */
export function safeErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof SafeError || error instanceof BackupCryptoError) {
    return error.message
  }
  if (error instanceof Error && ENV_MESSAGE.test(error.message)) {
    return error.message
  }
  return fallback
}

export interface CliOptions {
  /** The catalog alert to raise if the script fails. */
  alertId?: AlertId
  /** For tests. Defaults to one built from process.env. */
  alerter?: Alerter
  /**
   * Put a UTC timestamp in front of what this wrapper prints. On for the
   * unattended backups (their output goes to a log file); off for the restore
   * scripts, which are run by hand. Never touches the alert's contents.
   */
  stamp?: boolean
  /** Clock for the timestamps, for tests. */
  now?: Clock
  /** For tests: the guard's environment, arguments, and setting reader. */
  guard?: Pick<GuardOptions, 'env' | 'args' | 'read'>
}

const plainLog = (line: string) => console.log(line)
const plainError = (line: string) => console.error(line)

async function raiseFailure(options: CliOptions): Promise<void> {
  if (!options.alertId) return
  try {
    const alerter =
      options.alerter ??
      createAlerterFromEnv(options.stamp ? stampedLog(options.now) : plainLog)
    await alerter.raise(options.alertId)
  } catch {
    // An alert that can't be sent never changes the script's outcome.
  }
}

export function runCli(
  main: () => Promise<number>,
  fallback: string,
  options: CliOptions = {},
): Promise<void> {
  const printError = options.stamp ? stampedError(options.now) : plainError
  return main().then(
    async (code) => {
      process.exitCode = code
      if (code !== 0) await raiseFailure(options)
    },
    async (error: unknown) => {
      printError(safeErrorMessage(error, fallback))
      process.exitCode = 1
      await raiseFailure(options)
    },
  )
}

/**
 * runCli behind the jobs guard (src/jobs/runnerGuard.ts), for the scheduled
 * backups. The guard sits outside runCli on purpose: a run that is skipped
 * (another runner is active) or refused (a bad JOBS_RUNNER_ID) never reaches
 * runCli, so it can't raise the failure alert. It prints with timestamps.
 */
export function runGuardedCli(
  main: () => Promise<number>,
  fallback: string,
  options: CliOptions = {},
): Promise<void> {
  return runGuarded(
    async () => {
      await runCli(main, fallback, { ...options, stamp: true })
      return Number(process.exitCode ?? 0)
    },
    {
      log: stampedLog(options.now),
      logError: stampedError(options.now),
      ...options.guard,
    },
  ).then((code) => {
    process.exitCode = code
  })
}
