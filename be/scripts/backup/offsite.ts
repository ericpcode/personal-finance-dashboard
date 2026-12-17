/**
 * Core of backup:offsite and of restore:check --offsite (the CLIs are
 * ../backupOffsite.ts and ../restoreCheck.ts).
 *
 * Uploading is idempotent and add-only. For each kind of backup (db, tokens)
 * the local backups are compared, by file name and size, with the files
 * already in <remote>:<path>/<kind>/. A file that is missing there is
 * uploaded; a file that is already there is left alone; a file whose remote
 * copy has a different size is reported and NOT replaced. Nothing is ever
 * deleted or overwritten on the remote (see rclone.ts for how that is
 * enforced), so how long copies are kept offsite is decided by hand.
 *
 * After an upload the remote is listed again and each new file must be there
 * with the same size (and the same MD5, when the provider reports one) before
 * it counts. Only then is the newest confirmed stamp recorded, which is what
 * the offsite_copy_too_old check reads.
 *
 * The files are already encrypted (AES-256-GCM, BACKUP_ENCRYPTION_KEY), so
 * the remote only ever holds ciphertext, under names that are timestamps.
 *
 * OUTPUT RULE: counts and fixed text only. Never a remote or folder name,
 * a path, or anything from rclone's output.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseBackupTime } from '../../src/alerts/stale.js'
import { SafeError } from '../plaidTokenLoader.js'
import { assertOutsideRepo, listBackups, type BackupKind } from './paths.js'
import type { Rclone, RemoteFile } from './rclone.js'

export interface OffsiteTarget {
  /** Remote name from the rclone config. */
  remote: string
  /** Folder under the remote's root. */
  path: string
}

/** The remote folder for one kind: store:folder/db */
export function remoteDirFor(target: OffsiteTarget, kind: BackupKind): string {
  return `${target.remote}:${target.path}/${kind}`
}

async function md5Of(file: string): Promise<string> {
  const hash = createHash('md5')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** True when the remote copy has this size and, if it has an MD5, this MD5. */
async function matches(
  local: string,
  size: number,
  remote: RemoteFile | undefined,
): Promise<boolean> {
  if (!remote || remote.size !== size) return false
  return remote.md5 === undefined || remote.md5 === (await md5Of(local))
}

export interface UploadOptions {
  dir: string
  kinds: readonly BackupKind[]
  target: OffsiteTarget
  rclone: Rclone
  /** Called once per kind with the newest confirmed stamp. May fail quietly. */
  record(kind: BackupKind, stamp: string): Promise<void>
  log: (line: string) => void
}

export interface UploadResult {
  uploaded: number
  alreadyThere: number
  failed: number
}

/** The stamp in a backup file name: db-20261215T030000Z.dump.enc -> 20261215T030000Z */
export function stampOf(name: string): string {
  return /(\d{8}T\d{6}Z)/.exec(name)?.[1] ?? ''
}

export async function uploadOffsite(o: UploadOptions): Promise<UploadResult> {
  const total: UploadResult = { uploaded: 0, alreadyThere: 0, failed: 0 }

  for (const kind of o.kinds) {
    const label = kind === 'db' ? 'database' : 'tokens'
    // Only names with a real date: the stamp recorded below must be readable.
    const names = (await listBackups(o.dir, kind)).filter(
      (n) => parseBackupTime(n, kind) !== null,
    )
    if (names.length === 0) {
      o.log(`Offsite ${label}: no local backups to copy`)
      continue
    }
    const remoteDir = remoteDirFor(o.target, kind)
    let before: Map<string, RemoteFile>
    try {
      before = new Map((await o.rclone.list(remoteDir)).map((f) => [f.name, f]))
    } catch (error) {
      o.log(`Offsite ${label}: ${(error as Error).message}`)
      total.failed += names.length
      continue
    }

    const confirmed: string[] = []
    const sent: { name: string; file: string; size: number }[] = []
    let failed = 0
    let already = 0
    // Newest first, so the most valuable copy is protected first.
    for (const name of [...names].reverse()) {
      const file = path.join(o.dir, name)
      const { size } = await stat(file)
      const existing = before.get(name)
      if (existing) {
        if (await matches(file, size, existing)) {
          confirmed.push(name)
          already++
        } else {
          failed++
          o.log(
            `Offsite ${label}: a remote copy differs from the local file; it was not replaced`,
          )
        }
        continue
      }
      try {
        await o.rclone.upload(file, `${remoteDir}/${name}`)
        sent.push({ name, file, size })
      } catch (error) {
        failed++
        o.log(`Offsite ${label}: upload failed: ${(error as Error).message}`)
      }
    }

    let uploaded = 0
    if (sent.length > 0) {
      try {
        const after = new Map(
          (await o.rclone.list(remoteDir)).map((f) => [f.name, f]),
        )
        for (const s of sent) {
          if (await matches(s.file, s.size, after.get(s.name))) {
            confirmed.push(s.name)
            uploaded++
          } else {
            failed++
            o.log(`Offsite ${label}: an uploaded file could not be confirmed`)
          }
        }
      } catch (error) {
        failed += sent.length
        o.log(`Offsite ${label}: ${(error as Error).message}`)
      }
    }

    const newest = confirmed.sort().at(-1)
    if (newest) await o.record(kind, stampOf(newest))
    o.log(
      `Offsite ${label}: ${names.length} local, ${already} already there, ${uploaded} uploaded, ${failed} failed`,
    )
    total.alreadyThere += already
    total.uploaded += uploaded
    total.failed += failed
  }
  return total
}

export interface FetchedBackup {
  /** The downloaded file, in a new temporary folder. */
  file: string
  /** Removes the temporary folder. Always call it. */
  cleanup(): Promise<void>
}

/**
 * Download the newest offsite copy of one kind into a new temporary folder
 * (outside the repository) and check it against the remote listing.
 */
export async function fetchNewestOffsite(o: {
  target: OffsiteTarget
  kind: BackupKind
  rclone: Rclone
  tmpRoot?: string
}): Promise<FetchedBackup> {
  const remoteDir = remoteDirFor(o.target, o.kind)
  const files = (await o.rclone.list(remoteDir)).filter(
    (f) => parseBackupTime(f.name, o.kind) !== null,
  )
  const newest = files.sort((a, b) => (a.name < b.name ? -1 : 1)).at(-1)
  if (!newest) throw new SafeError('No offsite copies of that kind were found')

  const root = o.tmpRoot ?? tmpdir()
  const dir = await mkdtemp(path.join(root, 'pfd-offsite-'))
  const cleanup = () => rm(dir, { recursive: true, force: true })
  try {
    await assertOutsideRepo(dir, 'The temporary folder')
    const file = path.join(dir, newest.name)
    await o.rclone.download(`${remoteDir}/${newest.name}`, file)
    const { size } = await stat(file)
    if (size !== newest.size || !(await matches(file, size, newest))) {
      throw new SafeError(
        'The downloaded file does not match the remote listing (size or checksum)',
      )
    }
    return { file, cleanup }
  } catch (error) {
    await cleanup()
    throw error
  }
}
