/**
 * Check that a backup decrypts and restores. Run by the owner only:
 *
 *   npm run restore:check [-- <backup file>]
 *
 * With no file, checks the newest db backup in BACKUP_DIR.
 * - *.dump.enc: restores into a temporary database in the local
 *   docker-compose test-db service, prints table names and row counts, and
 *   drops it. Refuses a Docker daemon that isn't local. Never reads
 *   DATABASE_URL.
 * - *.tokens.enc: decrypts and validates every entry; prints the count.
 * Needs BACKUP_ENCRYPTION_KEY. See backup/dbRestoreCheck.ts.
 */
import { parseArgs } from 'node:util'
import { loadEnv, requireBackupEncryptionKey } from '../src/config/env.js'
import { runCli } from './backup/cli.js'
import { checkDbBackup } from './backup/dbRestoreCheck.js'
import { spawnProcess } from './backup/docker.js'
import { backupKindOf, newestBackup, resolveBackupDir } from './backup/paths.js'
import { checkTokenBackup } from './backup/tokenBackup.js'
import { SafeError } from './plaidTokenLoader.js'

const USAGE = 'Usage: restore:check [<file.dump.enc | file.tokens.enc>]'

async function main(): Promise<number> {
  let positionals: string[]
  try {
    positionals = parseArgs({
      allowPositionals: true,
      strict: true,
    }).positionals
  } catch {
    throw new SafeError(USAGE)
  }
  if (positionals.length > 1) throw new SafeError(USAGE)

  const env = loadEnv()
  const key = requireBackupEncryptionKey(env)
  const file =
    positionals[0] ?? (await newestBackup(resolveBackupDir(env), 'db'))
  if (!file) throw new SafeError('No database backups found in BACKUP_DIR')

  const log = (line: string) => console.log(line)
  const kind = backupKindOf(file)
  if (kind === 'tokens') {
    await checkTokenBackup(file, key, log)
    return 0
  }
  if (kind === 'db') {
    const { ok } = await checkDbBackup({
      file,
      key,
      spawner: spawnProcess,
      baseEnv: process.env,
      log,
    })
    return ok ? 0 : 1
  }
  throw new SafeError(`${USAGE} (file must end in .dump.enc or .tokens.enc)`)
}

void runCli(main, 'Restore check failed (details hidden)')
