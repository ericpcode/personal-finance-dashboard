/**
 * Core of backup:db (see ../backupDb.ts for the CLI).
 *
 * By default pg_dump runs in a throwaway postgres container, so no local
 * Postgres is needed. With mode "local" (PG_DUMP_MODE=local, used by the jobs
 * image, which has pg_dump and no Docker) it runs directly through the same
 * shell line, with only a short allowlist of environment variables.
 * DATABASE_URL reaches the container only through the environment
 * (`-e DATABASE_URL` names the variable; the value is never on a command
 * line). The dump streams from the container's stdout through AES-256-GCM
 * into BACKUP_DIR/db-<UTC timestamp>.dump.enc, which appears only after
 * pg_dump exited 0.
 *
 * OUTPUT RULE: only the backup file name (a timestamp), sizes, and counts
 * are logged. Never the URL, the key, or pg_dump's stderr.
 */
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { encryptToFile } from '../../src/security/fileCrypto.js'
import { SafeError } from '../plaidTokenLoader.js'
import type { PgDumpMode } from '../../src/config/env.js'
import {
  describeExit,
  describeLocalExit,
  dockerEnv,
  localPgDumpEnv,
  type Spawner,
  withSslRootCert,
} from './docker.js'
import { backupFileName, pruneBackups } from './paths.js'

/** Runs inside the container; reads the URL from its environment. */
export const PG_DUMP_SCRIPT =
  'exec pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL"'

export function pgDumpArgs(image: string): string[] {
  return [
    'run',
    '--rm',
    '-e',
    'DATABASE_URL',
    image,
    'sh',
    '-c',
    PG_DUMP_SCRIPT,
  ]
}

export interface DbBackupOptions {
  databaseUrl: string
  /** The postgres image, used only in "docker" mode. */
  image: string
  /** Defaults to "docker". */
  mode?: PgDumpMode
  dir: string
  key: Buffer
  keep: number
  now: Date
  spawner: Spawner
  /** Parent environment; app variables are removed before docker sees it. */
  baseEnv: NodeJS.ProcessEnv
  log: (line: string) => void
}

export interface DbBackupResult {
  file: string
  plaintextBytes: number
  pruned: number
}

export async function backupDatabase(
  options: DbBackupOptions,
): Promise<DbBackupResult> {
  const { dir, key, keep, now, spawner, log } = options
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, backupFileName('db', now))

  const local = options.mode === 'local'
  const url = withSslRootCert(options.databaseUrl)
  const env = local
    ? localPgDumpEnv(options.baseEnv, url)
    : dockerEnv(options.baseEnv, { DATABASE_URL: url })
  log(local ? 'Running pg_dump...' : `Running pg_dump in ${options.image}...`)
  const child = local
    ? spawner('sh', ['-c', PG_DUMP_SCRIPT], { env, stdin: 'ignore' })
    : spawner('docker', pgDumpArgs(options.image), { env, stdin: 'ignore' })

  let plaintextBytes: number
  try {
    plaintextBytes = await encryptToFile(child.stdout, file, key, {
      beforeCommit: async ({ plaintextBytes: bytes }) => {
        const code = await child.exit
        if (code !== 0) {
          throw new SafeError(
            local
              ? describeLocalExit('pg_dump', code, child.stderr())
              : describeExit('pg_dump', code),
          )
        }
        if (bytes === 0) throw new SafeError('pg_dump produced no output')
      },
    })
  } catch (error) {
    child.kill()
    throw error
  }

  log(
    `Backup written: ${path.basename(file)} (${formatSize(plaintextBytes)} before encryption)`,
  )
  const pruned = await pruneBackups(dir, 'db', keep)
  log(`Kept the newest ${keep} database backups; deleted ${pruned} older`)
  return { file, plaintextBytes, pruned }
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}
