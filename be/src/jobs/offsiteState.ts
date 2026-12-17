/**
 * What backup:offsite remembers between runs: for each kind of backup, the
 * UTC stamp (20261215T030000Z) of the newest backup whose copy is confirmed
 * offsite. It lives in app_settings, so the staleness check can read it
 * without any network access. Only a timestamp is stored: no file names, no
 * paths, no remote names.
 *
 * Writing never throws: a failure becomes a fixed kind, because a driver
 * error can carry connection details.
 */
import { inArray, sql } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { appSettings } from '../db/schema.js'
import { classifyError } from '../http/classify.js'

export type BackupKind = 'db' | 'tokens'

export const OFFSITE_KEYS: Record<BackupKind, string> = {
  db: 'offsite_newest_db',
  tokens: 'offsite_newest_tokens',
}

const STAMP = /^\d{8}T\d{6}Z$/

export type OffsiteNewest = Record<BackupKind, string | null>

export type RecordOutcome = 'recorded' | 'table_missing' | 'unreadable'

export async function recordOffsiteNewest(
  db: Pick<Database, 'insert'>,
  kind: BackupKind,
  stamp: string,
): Promise<RecordOutcome> {
  if (!STAMP.test(stamp)) return 'unreadable'
  try {
    await db
      .insert(appSettings)
      .values({ key: OFFSITE_KEYS[kind], value: stamp })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: stamp, updatedAt: sql`now()` },
      })
    return 'recorded'
  } catch (error) {
    // 42P01: the table does not exist (migrations not applied yet).
    return classifyError(error).sqlstate === '42P01'
      ? 'table_missing'
      : 'unreadable'
  }
}

/**
 * The recorded stamps. A missing row, or a value that is not a stamp (the
 * table was edited by hand), is null. A failed read throws: the caller
 * classifies it.
 */
export async function readOffsiteNewest(
  db: Pick<Database, 'select'>,
): Promise<OffsiteNewest> {
  const rows = await db
    .select({ key: appSettings.key, value: appSettings.value })
    .from(appSettings)
    .where(inArray(appSettings.key, Object.values(OFFSITE_KEYS)))
  const find = (key: string) => {
    const value = rows.find((r) => r.key === key)?.value
    return value !== undefined && STAMP.test(value) ? value : null
  }
  return { db: find(OFFSITE_KEYS.db), tokens: find(OFFSITE_KEYS.tokens) }
}
