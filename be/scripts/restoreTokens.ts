/**
 * Restore Plaid token files from an encrypted backup. Run by the owner only:
 *
 *   npm run restore:tokens -- [<file.tokens.enc>] --to <folder>
 *
 * With no file, uses the newest tokens backup in BACKUP_DIR. Writes one JSON
 * file per entry (plaid-token-001.json, ...) into --to. Refuses a folder
 * inside the repo and refuses to overwrite existing files. Needs
 * BACKUP_ENCRYPTION_KEY. Prints the count only. See backup/tokenBackup.ts.
 */
import path from 'node:path'
import { parseArgs } from 'node:util'
import { loadEnv, requireBackupEncryptionKey } from '../src/config/env.js'
import { runCli } from './backup/cli.js'
import {
  assertOutsideRepo,
  backupKindOf,
  newestBackup,
  resolveBackupDir,
} from './backup/paths.js'
import { restoreTokens } from './backup/tokenBackup.js'
import { SafeError } from './plaidTokenLoader.js'

const USAGE = 'Usage: restore:tokens [<file.tokens.enc>] --to <folder>'

async function main(): Promise<number> {
  let to: string | undefined
  let positionals: string[]
  try {
    const parsed = parseArgs({
      options: { to: { type: 'string' } },
      allowPositionals: true,
      strict: true,
    })
    to = parsed.values.to
    positionals = parsed.positionals
  } catch {
    throw new SafeError(USAGE)
  }
  if (!to?.trim() || positionals.length > 1) throw new SafeError(USAGE)
  const target = path.resolve(to)
  await assertOutsideRepo(target, 'The --to folder')

  const env = loadEnv()
  const key = requireBackupEncryptionKey(env)
  const file =
    positionals[0] ?? (await newestBackup(resolveBackupDir(env), 'tokens'))
  if (!file) throw new SafeError('No tokens backups found in BACKUP_DIR')
  if (backupKindOf(file) !== 'tokens') {
    throw new SafeError(`${USAGE} (file must end in .tokens.enc)`)
  }

  await restoreTokens({
    file,
    to: target,
    key,
    log: (line) => console.log(line),
  })
  return 0
}

void runCli(main, 'Token restore failed (details hidden)')
