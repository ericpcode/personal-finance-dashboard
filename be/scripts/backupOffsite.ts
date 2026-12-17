/**
 * Copy encrypted backups to offsite storage with rclone. Run by the owner
 * and by a scheduled task, never by Claude:
 *
 *   npm run backup:offsite
 *
 * Uploads the backups in BACKUP_DIR that are not offsite yet (db and, unless
 * BACKUP_KINDS_EXPECTED says otherwise, tokens) to
 * <OFFSITE_REMOTE>:<OFFSITE_PATH>/db and /tokens. Add-only: nothing on the
 * remote is ever deleted or replaced, so keeping the remote tidy is done by
 * hand (docs/OFFSITE.md). Needs OFFSITE_REMOTE and OFFSITE_RCLONE_CONFIG,
 * and rclone installed. With DATABASE_URL it also records what is confirmed
 * offsite, for the offsite_copy_too_old check.
 *
 * NOT behind the active-runner guard (src/jobs/runnerGuard.ts): it only
 * copies files that already exist, and copying twice is harmless, so it is
 * safe to run in both places. Exit codes: 0 done, 1 something failed (the
 * offsite_upload_failed alert is raised), 2 offsite copies are not set up.
 * Output is timestamped, counts and fixed text only.
 */
import {
  type Env,
  isOffsiteEnabled,
  loadEnv,
  requireDatabaseUrl,
} from '../src/config/env.js'
import { createDb } from '../src/db/client.js'
import { stampedError, stampedLog } from '../src/logging/timestamp.js'
import { runCli } from './backup/cli.js'
import { spawnProcess } from './backup/docker.js'
import { runOffsiteJob } from './backup/offsiteJob.js'
import { assertOutsideRepo, resolveBackupDir } from './backup/paths.js'
import { createRclone } from './backup/rclone.js'
import { SafeError } from './plaidTokenLoader.js'

async function main(): Promise<number> {
  if (process.argv.length > 2) throw new SafeError('Usage: backup:offsite')

  const env = loadEnv()
  const dir = resolveBackupDir(env)
  await assertOutsideRepo(dir, 'BACKUP_DIR')

  let handle: ReturnType<typeof createDb> | undefined
  try {
    handle = createDb(requireDatabaseUrl(env), {
      connectionTimeoutMillis: 30_000,
    })
    handle.pool.on('error', () => {})
  } catch {
    handle = undefined
  }
  try {
    return await runOffsiteJob({
      env,
      dir,
      db: handle?.db,
      makeRclone: (config) =>
        createRclone({
          spawner: spawnProcess,
          bin: config.bin,
          configFile: config.configFile,
          baseEnv: process.env,
        }),
      log: stampedLog(),
    })
  } finally {
    await handle?.pool.end().catch(() => {})
  }
}

/** True unless the environment loads and OFFSITE_REMOTE is not set. */
function shouldRun(): boolean {
  let env: Env
  try {
    env = loadEnv()
  } catch {
    return true // a bad configuration is reported (and alerted) by main
  }
  return isOffsiteEnabled(env)
}

if (shouldRun()) {
  void runCli(main, 'Offsite copy failed (details hidden)', {
    alertId: 'offsite_upload_failed',
    stamp: true,
  })
} else {
  stampedError()(
    'Offsite copies are not set up (OFFSITE_REMOTE is not set); nothing to do. See docs/OFFSITE.md',
  )
  process.exitCode = 2
}
