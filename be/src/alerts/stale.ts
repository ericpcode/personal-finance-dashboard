/**
 * The rules behind alerts:check-stale, as pure functions. Nothing here reads
 * a file or the database: callers pass in file NAMES (never contents) and
 * timestamps, so the thresholds are easy to test exactly.
 */
import type { BackupKindValue } from './catalog.js'

export const DAY_MS = 24 * 60 * 60 * 1000
export const HOUR_MS = 60 * 60 * 1000

/** A backup older than this (strictly) is stale. */
export const BACKUP_STALE_DAYS = 14
/** A sync with no success for longer than this (strictly) is stale. */
export const SYNC_STALE_HOURS = 36
/** Storage and Plaid item limits alert at this percent used, or more. */
export const LIMIT_WARN_PERCENT = 80

export type BackupFileKind = 'db' | 'tokens'

/** UTC timestamp in a backup file name: 20261215T030000Z. */
const NAME_PATTERN: Record<BackupFileKind, RegExp> = {
  db: /^db-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.dump\.enc$/,
  tokens: /^tokens-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.tokens\.enc$/,
}

/**
 * The time in a backup file name, or null if the name is not one of ours or
 * is not a real date (20261345T000000Z). Only the name is read.
 */
export function parseBackupTime(
  name: string,
  kind: BackupFileKind,
): Date | null {
  const m = NAME_PATTERN[kind].exec(name)
  if (!m) return null
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s))
  const real =
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d &&
    date.getUTCHours() === h &&
    date.getUTCMinutes() === mi &&
    date.getUTCSeconds() === s
  return real ? date : null
}

/** The newest time among file names of one kind, or null if there are none. */
export function newestBackupTime(
  names: readonly string[],
  kind: BackupFileKind,
): Date | null {
  let newest: Date | null = null
  for (const name of names) {
    const time = parseBackupTime(name, kind)
    if (time && (!newest || time > newest)) newest = time
  }
  return newest
}

/** Age in milliseconds. A time in the future (a clock skew) counts as 0. */
export function ageMs(then: Date, now: Date): number {
  return Math.max(0, now.getTime() - then.getTime())
}

export function wholeDays(ms: number): number {
  return Math.floor(ms / DAY_MS)
}

export interface BackupCheck {
  /** Age in whole days of each kind's newest backup, or null if it has none. */
  ageDays: { database: number | null; tokens: number | null }
  /** Which kind(s) are stale, as the closed word the alert shows. */
  staleKind: BackupKindValue | null
  /** The age of the oldest stale kind that has a backup, if any does. */
  staleAgeDays: number | null
}

/** Which kinds of backup this machine is expected to have. */
export interface ExpectedKinds {
  db: boolean
  tokens: boolean
}

export const ALL_KINDS_EXPECTED: ExpectedKinds = { db: true, tokens: true }

/**
 * BACKUP_KINDS_EXPECTED: "db,tokens" (the default), "db", or "tokens", in any
 * order, with optional spaces. The jobs container has no Plaid token files,
 * so it expects "db" only. Anything else (a typo, an empty item, an unknown
 * word) is ignored and both kinds are expected, so a bad value can only make
 * the check stricter, never switch a check off. `ignored` says that happened.
 */
export function parseExpectedKinds(raw: string | undefined): {
  expected: ExpectedKinds
  ignored: boolean
} {
  if (raw === undefined || raw.trim() === '') {
    return { expected: ALL_KINDS_EXPECTED, ignored: false }
  }
  const words = raw.split(',').map((w) => w.trim())
  const known = words.every((w) => w === 'db' || w === 'tokens')
  if (!known) return { expected: ALL_KINDS_EXPECTED, ignored: true }
  return {
    expected: { db: words.includes('db'), tokens: words.includes('tokens') },
    ignored: false,
  }
}

/**
 * Stale means older than 14 days (strictly), or no backup at all. A kind that
 * is not expected is never stale (its age is still reported).
 */
export function checkBackups(
  names: { db: readonly string[]; tokens: readonly string[] },
  now: Date,
  expected: ExpectedKinds = ALL_KINDS_EXPECTED,
): BackupCheck {
  const newest = {
    database: newestBackupTime(names.db, 'db'),
    tokens: newestBackupTime(names.tokens, 'tokens'),
  }
  const age = {
    database: newest.database ? ageMs(newest.database, now) : null,
    tokens: newest.tokens ? ageMs(newest.tokens, now) : null,
  }
  const limit = BACKUP_STALE_DAYS * DAY_MS
  const dbStale = expected.db && (age.database === null || age.database > limit)
  const tokensStale =
    expected.tokens && (age.tokens === null || age.tokens > limit)
  const staleKind: BackupKindValue | null =
    dbStale && tokensStale
      ? 'database and tokens'
      : dbStale
        ? 'database'
        : tokensStale
          ? 'tokens'
          : null
  const staleAges = [
    ...(dbStale && age.database !== null ? [age.database] : []),
    ...(tokensStale && age.tokens !== null ? [age.tokens] : []),
  ]
  return {
    ageDays: {
      database: age.database === null ? null : wholeDays(age.database),
      tokens: age.tokens === null ? null : wholeDays(age.tokens),
    },
    staleKind,
    staleAgeDays: staleAges.length ? wholeDays(Math.max(...staleAges)) : null,
  }
}

/** An offsite copy older than this (strictly) is stale. */
export const OFFSITE_STALE_DAYS = 14

export interface OffsiteCheck {
  /** Age in whole days of each kind's newest offsite copy, or null if none. */
  ageDays: { database: number | null; tokens: number | null }
  staleKind: BackupKindValue | null
  staleAgeDays: number | null
}

/**
 * The newest confirmed offsite copy of each kind, as the UTC stamp that
 * backup:offsite recorded (20261215T030000Z), or null for none. A kind not in
 * `expected` is never stale. A copy is stale when it is more than 14 days
 * old or there is none. A stamp that is not a real date counts as none.
 */
export function checkOffsite(
  newest: { db: string | null; tokens: string | null },
  now: Date,
  expected: ExpectedKinds,
): OffsiteCheck {
  const time = (stamp: string | null, kind: BackupFileKind) =>
    stamp === null
      ? null
      : parseBackupTime(
          kind === 'db' ? `db-${stamp}.dump.enc` : `tokens-${stamp}.tokens.enc`,
          kind,
        )
  const t = { db: time(newest.db, 'db'), tokens: time(newest.tokens, 'tokens') }
  const age = {
    database: t.db ? ageMs(t.db, now) : null,
    tokens: t.tokens ? ageMs(t.tokens, now) : null,
  }
  const limit = OFFSITE_STALE_DAYS * DAY_MS
  const dbStale = expected.db && (age.database === null || age.database > limit)
  const tokensStale =
    expected.tokens && (age.tokens === null || age.tokens > limit)
  const staleKind: BackupKindValue | null =
    dbStale && tokensStale
      ? 'database and tokens'
      : dbStale
        ? 'database'
        : tokensStale
          ? 'tokens'
          : null
  const staleAges = [
    ...(dbStale && age.database !== null ? [age.database] : []),
    ...(tokensStale && age.tokens !== null ? [age.tokens] : []),
  ]
  return {
    ageDays: {
      database: age.database === null ? null : wholeDays(age.database),
      tokens: age.tokens === null ? null : wholeDays(age.tokens),
    },
    staleKind,
    staleAgeDays: staleAges.length ? wholeDays(Math.max(...staleAges)) : null,
  }
}

export interface SyncRunRow {
  /** The first recorded attempt of the job. */
  createdAt: Date
  lastSuccessAt: Date | null
}

/**
 * No row at all: nothing to judge, so the sync is not reported (it may not
 * have run since job_runs was added). A row means a run was attempted; it is
 * stale when its last success (or, if it never succeeded, its first attempt)
 * is more than 36 hours ago.
 */
export function checkSyncStaleness(
  row: SyncRunRow | null,
  now: Date,
): { stale: boolean; ageDays: number } | null {
  if (!row) return null
  const since = row.lastSuccessAt ?? row.createdAt
  const age = ageMs(since, now)
  return { stale: age > SYNC_STALE_HOURS * HOUR_MS, ageDays: wholeDays(age) }
}

/** A positive whole number from a setting, or undefined. */
export function parsePositiveInt(
  value: string | undefined,
): number | undefined {
  const text = value?.trim()
  if (!text || !/^\d{1,9}$/.test(text)) return undefined
  const n = Number(text)
  return n >= 1 ? n : undefined
}

/** Percent used, rounded down, from a count and a limit (both whole). */
export function percentUsed(used: bigint, limit: bigint): number {
  if (limit <= 0n || used < 0n) return 0
  return Number((used * 100n) / limit)
}

export function atLimitWarning(percent: number): boolean {
  return percent >= LIMIT_WARN_PERCENT
}

/** True on a Monday in the given IANA time zone. */
export function isMonday(now: Date, timeZone: string): boolean {
  const day = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    timeZone,
  }).format(now)
  return day === 'Mon'
}
