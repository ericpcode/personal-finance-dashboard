/**
 * Encrypted backup of the database in DATABASE_URL. Run by the owner only:
 *
 *   npm run backup:db [-- --keep 14]
 *
 * Needs Docker, DATABASE_URL, and BACKUP_ENCRYPTION_KEY. Writes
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
} from '../src/config/env.js'
import { stampedLog } from '../src/logging/timestamp.js'
import { runCli } from './backup/cli.js'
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
      options: { keep: { type: 'string' } },
      strict: true,
      allowPositionals: false,
    })
    keepArg = values.keep
  } catch {
    throw new SafeError('Usage: backup:db [--keep N]')
  }
  const keep = parseKeep(keepArg)

  // Env errors name variables only, never values.
  const env = loadEnv()
  const key = requireBackupEncryptionKey(env)
  const databaseUrl = requireDatabaseUrl(env)
  const image = requirePgDockerImage(env)
  const dir = resolveBackupDir(env)
  await assertOutsideRepo(dir, 'BACKUP_DIR')

  await backupDatabase({
    databaseUrl,
    image,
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

void runCli(main, 'Database backup failed (details hidden)', {
  alertId: 'backup_db_failed',
  stamp: true,
})
