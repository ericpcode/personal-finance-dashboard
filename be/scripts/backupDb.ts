/**
 * Encrypted backup of the database in DATABASE_URL. Run by the owner only:
 *
 *   npm run backup:db [-- --keep 14]
 *
 * Needs DATABASE_URL, BACKUP_ENCRYPTION_KEY, and either Docker (the default,
 * PG_DUMP_MODE=docker) or pg_dump on PATH (PG_DUMP_MODE=local, as in the jobs
 * container). Writes
 * BACKUP_DIR/db-<UTC timestamp>.dump.enc (BACKUP_DIR defaults to
 * %USERPROFILE%\finance-backups and must be outside the repo), then keeps the
 * newest --keep backups. See backup/dbBackup.ts.
 */
import { parseArgs } from 'node:util'
import {
  loadEnv,
  requireBackupEncryptionKey,
  requireDatabaseUrl,
  requirePgDockerImage,
  requirePgDumpMode,
} from '../src/config/env.js'
import { stampedLog } from '../src/logging/timestamp.js'
import { runGuardedCli } from './backup/cli.js'
import { backupDatabase } from './backup/dbBackup.js'
import { spawnProcess } from './backup/docker.js'
import {
  assertOutsideRepo,
  parseKeep,
  resolveBackupDir,
} from './backup/paths.js'
import { SafeError } from './plaidTokenLoader.js'

async function main(): Promise<number> {
  let keepArg: string | undefined
  try {
    const { values } = parseArgs({
      options: { keep: { type: 'string' }, force: { type: 'boolean' } },
      strict: true,
      allowPositionals: false,
    })
    keepArg = values.keep
  } catch {
    throw new SafeError('Usage: backup:db [--keep N] [--force]')
  }
  const keep = parseKeep(keepArg)

  // Env errors name variables only, never values.
  const env = loadEnv()
  const key = requireBackupEncryptionKey(env)
  const databaseUrl = requireDatabaseUrl(env)
  const mode = requirePgDumpMode(env)
  // The image is only used (and only checked) when pg_dump runs in Docker.
  const image = mode === 'docker' ? requirePgDockerImage(env) : ''
  const dir = resolveBackupDir(env)
  await assertOutsideRepo(dir, 'BACKUP_DIR')

  await backupDatabase({
    databaseUrl,
    image,
    mode,
    dir,
    key,
    keep,
    now: new Date(),
    spawner: spawnProcess,
    baseEnv: process.env,
    log: stampedLog(),
  })
  return 0
}

// The guard comes first: a skipped run does nothing else (see runnerGuard.ts).
void runGuardedCli(main, 'Database backup failed (details hidden)', {
  alertId: 'backup_db_failed',
})
