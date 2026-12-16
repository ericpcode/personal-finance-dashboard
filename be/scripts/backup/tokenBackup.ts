/**
 * Core of backup:tokens and restore:tokens, and the tokens half of
 * restore:check.
 *
 * A tokens backup is one JSON array (one element per token file, as parsed)
 * encrypted like the database backups. File names are not stored; restore
 * writes plaid-token-001.json, plaid-token-002.json, and so on, which the
 * token loader reads the same way.
 *
 * OUTPUT RULE: counts only. Never file names from the token folder, labels,
 * item IDs, tokens, file contents, or JSON.parse messages (they can quote
 * the input).
 */
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  decryptFileToBuffer,
  encryptBufferToFile,
} from '../../src/security/fileCrypto.js'
import { SafeError, tokenFileSchema } from '../plaidTokenLoader.js'
import { backupFileName } from './paths.js'

/** Parsed contents of every *.json file in dir, in file-name order. */
export async function readTokenFiles(dir: string): Promise<unknown[]> {
  let names: string[]
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    names = entries
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.json'))
      .map((e) => e.name)
      .sort()
  } catch {
    throw new SafeError('Token directory not found or not readable')
  }
  if (names.length === 0) {
    throw new SafeError('No token files (*.json) found; nothing written')
  }

  const entries: unknown[] = []
  let unreadable = 0
  for (const name of names) {
    try {
      entries.push(JSON.parse(await readFile(path.join(dir, name), 'utf8')))
    } catch {
      unreadable++
    }
  }
  if (unreadable > 0) {
    throw new SafeError(
      `${unreadable} of ${names.length} token files are not readable JSON; nothing written`,
    )
  }
  return entries
}

/** How many entries fail the token file schema. */
export function countInvalidEntries(entries: unknown[]): number {
  return entries.filter((e) => !tokenFileSchema.safeParse(e).success).length
}

export interface TokenBackupOptions {
  tokensDir: string
  dir: string
  key: Buffer
  now: Date
  log: (line: string) => void
}

export async function backupTokens(
  options: TokenBackupOptions,
): Promise<{ file: string; count: number }> {
  const { tokensDir, dir, key, now, log } = options
  const entries = await readTokenFiles(tokensDir)
  const invalid = countInvalidEntries(entries)

  await mkdir(dir, { recursive: true })
  const file = path.join(dir, backupFileName('tokens', now))
  const plaintext = Buffer.from(JSON.stringify(entries), 'utf8')
  try {
    await encryptBufferToFile(plaintext, file, key)
  } finally {
    plaintext.fill(0)
  }

  log(`Backed up ${entries.length} token files to ${path.basename(file)}`)
  if (invalid > 0) {
    log(
      `Warning: ${invalid} of them are missing label, item_id, access_token, or saved`,
    )
  }
  return { file, count: entries.length }
}

/**
 * Decrypt a tokens backup (authenticated before anything is parsed) and
 * return its entries.
 */
export async function readTokenBackup(
  file: string,
  key: Buffer,
): Promise<unknown[]> {
  const plaintext = await decryptFileToBuffer(file, key)
  let parsed: unknown
  try {
    parsed = JSON.parse(plaintext.toString('utf8'))
  } catch {
    throw new SafeError('Tokens backup does not contain valid JSON')
  } finally {
    plaintext.fill(0)
  }
  if (!Array.isArray(parsed)) {
    throw new SafeError('Tokens backup is not a JSON array')
  }
  return parsed as unknown[]
}

/**
 * restore:check for a tokens backup: decrypt, then require every entry to
 * have label, item_id, access_token, and saved. Returns the count.
 */
export async function checkTokenBackup(
  file: string,
  key: Buffer,
  log: (line: string) => void,
): Promise<number> {
  const entries = await readTokenBackup(file, key)
  const invalid = countInvalidEntries(entries)
  if (invalid > 0) {
    throw new SafeError(
      `Tokens backup decrypted, but ${invalid} of ${entries.length} entries are missing label, item_id, access_token, or saved`,
    )
  }
  log(`Tokens backup OK: ${entries.length} entries`)
  return entries.length
}

export function restoredTokenFileName(index: number): string {
  return `plaid-token-${String(index + 1).padStart(3, '0')}.json`
}

export interface TokenRestoreOptions {
  file: string
  to: string
  key: Buffer
  log: (line: string) => void
}

/**
 * Write each entry of a tokens backup to its own JSON file in `to`.
 * Refuses to overwrite: if any target file exists, nothing is written.
 * The caller checks that `to` is outside the repository.
 */
export async function restoreTokens(
  options: TokenRestoreOptions,
): Promise<number> {
  const { file, to, key, log } = options
  const entries = await readTokenBackup(file, key)
  if (entries.length === 0) {
    throw new SafeError('Tokens backup is empty; nothing written')
  }

  await mkdir(to, { recursive: true })
  const targets = entries.map((_, i) => path.join(to, restoredTokenFileName(i)))
  let existing = 0
  for (const target of targets) {
    try {
      await access(target)
      existing++
    } catch {
      // Doesn't exist: good.
    }
  }
  if (existing > 0) {
    throw new SafeError(
      `${existing} target files already exist; refusing to overwrite. Use an empty folder`,
    )
  }

  let written = 0
  for (const [i, entry] of entries.entries()) {
    try {
      await writeFile(
        targets[i] as string,
        `${JSON.stringify(entry, null, 2)}\n`,
        {
          encoding: 'utf8',
          flag: 'wx',
          mode: 0o600,
        },
      )
    } catch {
      throw new SafeError(
        `Stopped after writing ${written} of ${entries.length} token files (a file could not be created)`,
      )
    }
    written++
  }
  log(`Restored ${written} token files`)
  return written
}
