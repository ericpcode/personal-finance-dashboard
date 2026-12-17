/**
 * The steps of backup:offsite, with everything outside injected so tests run
 * with a fake rclone, a temp folder, and a fake database.
 */
import { parseExpectedKinds } from '../../src/alerts/stale.js'
import {
  type Env,
  requireOffsiteConfig,
  type OffsiteConfig,
} from '../../src/config/env.js'
import type { Database } from '../../src/db/client.js'
import { SafeError } from '../plaidTokenLoader.js'
import { uploadOffsite } from './offsite.js'
import { recordOffsiteNewest } from '../../src/jobs/offsiteState.js'
import { assertOutsideRepo, type BackupKind } from './paths.js'
import type { Rclone } from './rclone.js'

export interface OffsiteJobOptions {
  env: Env
  /** Where backups are read from (already resolved, already outside the repo). */
  dir: string
  /** Built from the checked config; tests pass a fake. */
  makeRclone(config: OffsiteConfig): Rclone
  /** Absent when there is no database: nothing is recorded. */
  db?: Pick<Database, 'insert'>
  log: (line: string) => void
}

/** The kinds to copy: the same ones the staleness check expects. */
export function kindsToCopy(env: Pick<Env, 'BACKUP_KINDS_EXPECTED'>): {
  kinds: BackupKind[]
  ignored: boolean
} {
  const { expected, ignored } = parseExpectedKinds(env.BACKUP_KINDS_EXPECTED)
  const kinds: BackupKind[] = []
  if (expected.db) kinds.push('db')
  if (expected.tokens) kinds.push('tokens')
  return { kinds, ignored }
}

/**
 * Returns 0 when every local backup of the expected kinds is confirmed
 * offsite. Throws a SafeError (so the failure alert is raised) when any file
 * failed; everything that did succeed is still recorded first.
 */
export async function runOffsiteJob(o: OffsiteJobOptions): Promise<number> {
  const config = requireOffsiteConfig(o.env)
  // The config file holds the login token: it must not live in the repo.
  await assertOutsideRepo(config.configFile, 'OFFSITE_RCLONE_CONFIG')

  const { kinds, ignored } = kindsToCopy(o.env)
  if (ignored) {
    o.log('BACKUP_KINDS_EXPECTED ignored (use db, tokens, or db,tokens)')
  }

  let warnedRecord = false
  const result = await uploadOffsite({
    dir: o.dir,
    kinds,
    target: { remote: config.remote, path: config.path },
    rclone: o.makeRclone(config),
    record: async (kind, stamp) => {
      const outcome = o.db
        ? await recordOffsiteNewest(o.db, kind, stamp)
        : 'no_database'
      if (outcome !== 'recorded' && !warnedRecord) {
        warnedRecord = true
        o.log(
          outcome === 'no_database'
            ? 'Offsite state not recorded (no DATABASE_URL); the offsite_copy_too_old check cannot see these copies'
            : outcome === 'table_missing'
              ? 'Offsite state not recorded (table missing: run db:migrate)'
              : 'Offsite state not recorded (database unavailable)',
        )
      }
    },
    log: o.log,
  })

  if (result.failed > 0) {
    throw new SafeError(
      `Offsite copy incomplete: ${result.failed} file(s) failed (see the lines above)`,
    )
  }
  o.log(
    `Offsite copy complete: ${result.uploaded} uploaded, ${result.alreadyThere} already there`,
  )
  return 0
}
