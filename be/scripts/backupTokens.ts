/**
 * Encrypted backup of the Plaid token files. Run by the owner only:
 *
 *   npm run backup:tokens
 *
 * Reads every *.json file in PLAID_TOKENS_DIR (default
 * %LOCALAPPDATA%\plaid-tokens), packs them into one JSON array in memory,
 * and encrypts it to BACKUP_DIR/tokens-<UTC timestamp>.tokens.enc. Needs
 * BACKUP_ENCRYPTION_KEY. Prints the file count only. See
 * backup/tokenBackup.ts.
 *
 * NOT behind the active-runner guard (src/jobs/runnerGuard.ts): the token
 * files exist only on the owner's PC, so this job belongs to the PC whatever
 * the active runner is, and the jobs container does not run it. Output is
 * timestamped like the other unattended jobs.
 */
import { loadEnv, requireBackupEncryptionKey } from '../src/config/env.js'
import { stampedLog } from '../src/logging/timestamp.js'
import { runCli } from './backup/cli.js'
import { assertOutsideRepo, resolveBackupDir } from './backup/paths.js'
import { backupTokens } from './backup/tokenBackup.js'
import { resolveTokensDir, SafeError } from './plaidTokenLoader.js'

async function main(): Promise<number> {
  if (process.argv.length > 2) throw new SafeError('Usage: backup:tokens')

  const env = loadEnv()
  const key = requireBackupEncryptionKey(env)
  const dir = resolveBackupDir(env)
  await assertOutsideRepo(dir, 'BACKUP_DIR')

  await backupTokens({
    tokensDir: resolveTokensDir(process.env),
    dir,
    key,
    now: new Date(),
    log: stampedLog(),
  })
  return 0
}

void runCli(main, 'Token backup failed (details hidden)', {
  alertId: 'backup_tokens_failed',
  stamp: true,
})
