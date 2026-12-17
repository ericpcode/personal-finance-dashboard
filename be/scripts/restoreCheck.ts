/**
 * Check that a backup decrypts and restores. Run by the owner only:
 *
 *   npm run restore:check [-- <backup file>]
 *   npm run restore:check -- --offsite [db|tokens]
 *
 * With no file, checks the newest db backup in BACKUP_DIR. With --offsite it
 * downloads the newest offsite copy of that kind (default db) into a
 * temporary folder, checks it against the remote listing, runs the check
 * below on it, and deletes the download. Needs the OFFSITE_* settings and
 * rclone; run by the owner only.
 * - *.dump.enc: restores into a temporary database in the local
 *   docker-compose test-db service, prints table names and row counts, and
 *   drops it. Refuses a Docker daemon that isn't local. Never reads
 *   DATABASE_URL.
 * - *.tokens.enc: decrypts and validates every entry; prints the count.
 * Needs BACKUP_ENCRYPTION_KEY. See backup/dbRestoreCheck.ts.
 */
import { parseArgs } from 'node:util'
import {
  loadEnv,
  requireBackupEncryptionKey,
  requireOffsiteConfig,
} from '../src/config/env.js'
import { runCli } from './backup/cli.js'
import { checkDbBackup } from './backup/dbRestoreCheck.js'
import { spawnProcess } from './backup/docker.js'
import { fetchNewestOffsite } from './backup/offsite.js'
import {
  assertOutsideRepo,
  backupKindOf,
  newestBackup,
  resolveBackupDir,
} from './backup/paths.js'
import { createRclone } from './backup/rclone.js'
import { checkTokenBackup } from './backup/tokenBackup.js'
import { SafeError } from './plaidTokenLoader.js'

const USAGE =
  'Usage: restore:check [<file.dump.enc | file.tokens.enc>] | restore:check --offsite [db|tokens]'

async function main(): Promise<number> {
  let positionals: string[]
  let offsite: boolean
  try {
    const parsed = parseArgs({
      options: { offsite: { type: 'boolean' } },
      allowPositionals: true,
      strict: true,
    })
    positionals = parsed.positionals
    offsite = parsed.values.offsite === true
  } catch {
    throw new SafeError(USAGE)
  }
  if (positionals.length > 1) throw new SafeError(USAGE)

  const env = loadEnv()
  const key = requireBackupEncryptionKey(env)
  const log = (line: string) => console.log(line)

  if (offsite) {
    const word = positionals[0] ?? 'db'
    if (word !== 'db' && word !== 'tokens') throw new SafeError(USAGE)
    const config = requireOffsiteConfig(env)
    await assertOutsideRepo(config.configFile, 'OFFSITE_RCLONE_CONFIG')
    const rclone = createRclone({
      spawner: spawnProcess,
      bin: config.bin,
      configFile: config.configFile,
      baseEnv: process.env,
    })
    log('Downloading the newest offsite copy...')
    const fetched = await fetchNewestOffsite({
      target: { remote: config.remote, path: config.path },
      kind: word,
      rclone,
    })
    log('Downloaded; size and checksum match the remote listing')
    try {
      return await checkFile(fetched.file, key, log)
    } finally {
      await fetched.cleanup()
    }
  }

  const file =
    positionals[0] ?? (await newestBackup(resolveBackupDir(env), 'db'))
  if (!file) throw new SafeError('No database backups found in BACKUP_DIR')
  return checkFile(file, key, log)
}

async function checkFile(
  file: string,
  key: Buffer,
  log: (line: string) => void,
): Promise<number> {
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
