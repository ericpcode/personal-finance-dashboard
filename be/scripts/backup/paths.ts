/**
 * Where backups live and how they are named, plus the guard that keeps them
 * out of the repository. Backup file names are UTC timestamps only, so they
 * are safe to print.
 */
import { readdir, realpath, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SafeError } from '../plaidTokenLoader.js'

/** Repository root: this file is at be/scripts/backup/. */
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** The local test Postgres compose file at the repository root. */
export const COMPOSE_FILE = path.join(REPO_ROOT, 'docker-compose.yml')

export type BackupKind = 'db' | 'tokens'

const SUFFIX: Record<BackupKind, string> = {
  db: '.dump.enc',
  tokens: '.tokens.enc',
}

const NAME_PATTERN: Record<BackupKind, RegExp> = {
  db: /^db-\d{8}T\d{6}Z\.dump\.enc$/,
  tokens: /^tokens-\d{8}T\d{6}Z\.tokens\.enc$/,
}

/** BACKUP_DIR, else %USERPROFILE%\finance-backups. Not yet checked. */
export function resolveBackupDir(env: {
  BACKUP_DIR?: string | undefined
  USERPROFILE?: string | undefined
}): string {
  const configured = env.BACKUP_DIR?.trim()
  if (configured) return path.resolve(configured)
  return path.resolve(env.USERPROFILE || homedir(), 'finance-backups')
}

/** UTC timestamp like 20261215T030000Z (sorts by time as text). */
export function utcTimestamp(date: Date): string {
  return date
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/[-:]/g, '')
}

export function backupFileName(kind: BackupKind, date: Date): string {
  return `${kind}-${utcTimestamp(date)}${SUFFIX[kind]}`
}

/** Which kind of backup a path names, by its suffix, or null. */
export function backupKindOf(file: string): BackupKind | null {
  const name = path.basename(file).toLowerCase()
  if (name.endsWith(SUFFIX.db)) return 'db'
  if (name.endsWith(SUFFIX.tokens)) return 'tokens'
  return null
}

/**
 * Real path of p, following links. For a path that doesn't exist yet, the
 * nearest existing parent is resolved and the rest appended.
 */
async function realpathNearest(p: string): Promise<string> {
  const absolute = path.resolve(p)
  const missing: string[] = []
  let current = absolute
  for (;;) {
    try {
      return path.join(await realpath(current), ...missing.reverse())
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return absolute
      missing.push(path.basename(current))
      current = parent
    }
  }
}

/** True if child is parent itself or anywhere under it. */
export function isInsideDir(child: string, parent: string): boolean {
  const norm = (p: string) =>
    process.platform === 'win32'
      ? path.resolve(p).toLowerCase()
      : path.resolve(p)
  const rel = path.relative(norm(parent), norm(child))
  if (rel === '') return true
  if (path.isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith(`..${path.sep}`)
}

/**
 * Throw if dir (after resolving links) is inside the repository. `what`
 * names the setting in the message, never the path.
 */
export async function assertOutsideRepo(
  dir: string,
  what: string,
  repoRoot: string = REPO_ROOT,
): Promise<void> {
  const [realDir, realRepo] = await Promise.all([
    realpathNearest(dir),
    realpathNearest(repoRoot),
  ])
  if (isInsideDir(realDir, realRepo) || isInsideDir(dir, repoRoot)) {
    throw new SafeError(
      `${what} is inside the repository; choose a folder outside it`,
    )
  }
}

/** Backup files of one kind in dir, oldest first. Ignores anything else. */
export async function listBackups(
  dir: string,
  kind: BackupKind,
): Promise<string[]> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  return names.filter((n) => NAME_PATTERN[kind].test(n)).sort()
}

/** Newest backup of one kind in dir, or null. */
export async function newestBackup(
  dir: string,
  kind: BackupKind,
): Promise<string | null> {
  const names = await listBackups(dir, kind)
  const last = names.at(-1)
  return last ? path.join(dir, last) : null
}

/** Parse --keep: a whole number of at least 1. */
export function parseKeep(value: string | undefined, fallback = 14): number {
  if (value === undefined) return fallback
  if (!/^\d+$/.test(value) || Number(value) < 1) {
    throw new SafeError('--keep must be a whole number of at least 1')
  }
  return Number(value)
}

/**
 * Delete the oldest backups of one kind so at most `keep` remain. Only files
 * that match the backup naming pattern are considered. Returns how many were
 * deleted.
 */
export async function pruneBackups(
  dir: string,
  kind: BackupKind,
  keep: number,
): Promise<number> {
  if (!Number.isInteger(keep) || keep < 1) {
    throw new SafeError('keep must be a whole number of at least 1')
  }
  const names = await listBackups(dir, kind)
  const doomed = names.slice(0, Math.max(0, names.length - keep))
  for (const name of doomed) {
    await rm(path.join(dir, name))
  }
  return doomed.length
}
