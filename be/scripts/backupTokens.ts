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
 */
import { loadEnv, requireBackupEncryptionKey } from '../src/config/env.js'
import { withoutForce } from '../src/jobs/runnerGuard.js'
import { stampedLog } from '../src/logging/timestamp.js'
import { runGuardedCli } from './backup/cli.js'
import { assertOutsideRepo, resolveBackupDir } from './backup/paths.js'
import { backupTokens } from './backup/tokenBackup.js'
import { resolveTokensDir, SafeError } from './plaidTokenLoader.js'

async function main(): Promise<number> {
  if (withoutForce(process.argv.slice(2)).length > 0) {
    throw new SafeError('Usage: backup:tokens [--force]')
  }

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

// The guard comes first: a skipped run does nothing else (see runnerGuard.ts).
void runGuardedCli(main, 'Token backup failed (details hidden)', {
  alertId: 'backup_tokens_failed',
})
