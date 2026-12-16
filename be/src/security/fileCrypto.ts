/**
 * Streaming AES-256-GCM encryption for backup files (Node's built-in crypto).
 *
 * File format (version 1):
 *
 *   magic "PFDBKUP" (7 bytes) | version (1 byte) | IV (12 bytes)
 *   | ciphertext (any length) | auth tag (16 bytes)
 *
 * The magic and version bytes are passed as AAD, so a changed header fails
 * authentication too. Every file gets a fresh random IV.
 *
 * Decryption is streamed, so plaintext is emitted before the auth tag at the
 * end of the file has been checked. Callers that must not act on unverified
 * data either call verifyEncryptedFile() first or use decryptFileToBuffer(),
 * which returns only after the tag checks out. A wrong key, a tampered byte,
 * or a truncated file always ends in a BackupCryptoError.
 *
 * Errors never include keys, plaintext, or file contents, and nothing here
 * logs.
 */
import {
  createCipheriv,
  createDecipheriv,
  type DecipherGCM,
  randomBytes,
} from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { access, rename, rm } from 'node:fs/promises'
import { Readable, Transform, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const ALGORITHM = 'aes-256-gcm'
const KEY_BYTES = 32
const IV_BYTES = 12
const AUTH_TAG_BYTES = 16
const MAGIC = Buffer.from('PFDBKUP', 'ascii')
const FORMAT_VERSION = 1
/** Authenticated (AAD) part of the header: magic + version. */
const PREFIX = Buffer.concat([MAGIC, Buffer.from([FORMAT_VERSION])])
export const HEADER_BYTES = PREFIX.length + IV_BYTES

/** A backup could not be decrypted or is not a backup. The message is safe to print. */
export class BackupCryptoError extends Error {}

export const AUTH_FAILED_MESSAGE =
  'Backup authentication failed: wrong key, or the file was tampered with or truncated'

function assertKey(key: Buffer): void {
  if (key.length !== KEY_BYTES) {
    throw new BackupCryptoError(
      `Backup encryption key must be exactly ${KEY_BYTES} bytes`,
    )
  }
}

/** Transform: plaintext in, header + ciphertext + auth tag out. */
export function createEncryptStream(key: Buffer): Transform {
  assertKey(key)
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  })
  cipher.setAAD(PREFIX)
  let headerSent = false
  const sendHeader = (stream: Transform) => {
    if (!headerSent) {
      stream.push(Buffer.concat([PREFIX, iv]))
      headerSent = true
    }
  }

  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      sendHeader(this)
      const out = cipher.update(chunk)
      if (out.length > 0) this.push(out)
      callback()
    },
    flush(callback) {
      sendHeader(this)
      const out = cipher.final()
      if (out.length > 0) this.push(out)
      this.push(cipher.getAuthTag())
      callback()
    },
  })
}

/**
 * Transform: an encrypted file in, plaintext out. Fails with a
 * BackupCryptoError on a bad header, an unknown version, a file too short to
 * hold a tag, or a failed authentication (only known at the end).
 */
export function createDecryptStream(key: Buffer): Transform {
  assertKey(key)
  let header: Buffer = Buffer.alloc(0)
  let decipher: DecipherGCM | null = null
  // The last AUTH_TAG_BYTES seen so far: they may be the tag.
  let tail: Buffer = Buffer.alloc(0)

  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      let data = chunk
      if (!decipher) {
        header = Buffer.concat([header, data])
        // Reject a wrong magic as soon as it can be seen.
        const seen = Math.min(header.length, MAGIC.length)
        if (!header.subarray(0, seen).equals(MAGIC.subarray(0, seen))) {
          callback(new BackupCryptoError('Not a backup file (bad header)'))
          return
        }
        if (header.length < HEADER_BYTES) {
          callback()
          return
        }
        if (header[MAGIC.length] !== FORMAT_VERSION) {
          callback(new BackupCryptoError('Unsupported backup format version'))
          return
        }
        const iv = header.subarray(PREFIX.length, HEADER_BYTES)
        decipher = createDecipheriv(ALGORITHM, key, iv, {
          authTagLength: AUTH_TAG_BYTES,
        })
        decipher.setAAD(PREFIX)
        data = header.subarray(HEADER_BYTES)
        header = Buffer.alloc(0)
      }

      const combined = Buffer.concat([tail, data])
      if (combined.length <= AUTH_TAG_BYTES) {
        tail = combined
        callback()
        return
      }
      const bodyEnd = combined.length - AUTH_TAG_BYTES
      tail = Buffer.from(combined.subarray(bodyEnd))
      const out = decipher.update(combined.subarray(0, bodyEnd))
      if (out.length > 0) this.push(out)
      callback()
    },
    flush(callback) {
      if (!decipher) {
        callback(
          new BackupCryptoError(
            header.length === 0
              ? 'Backup file is empty'
              : 'Backup file is truncated (incomplete header)',
          ),
        )
        return
      }
      if (tail.length < AUTH_TAG_BYTES) {
        callback(
          new BackupCryptoError('Backup file is truncated (no auth tag)'),
        )
        return
      }
      try {
        decipher.setAuthTag(tail)
        const out = decipher.final()
        if (out.length > 0) this.push(out)
        callback()
      } catch {
        // Wrong key or changed data. Don't pass on the cause.
        callback(new BackupCryptoError(AUTH_FAILED_MESSAGE))
      }
    },
  })
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}

export interface EncryptToFileOptions {
  /**
   * Runs after the encrypted data is fully written but before the file gets
   * its final name. Throw to discard it (for example, when the process that
   * produced the data exited with an error).
   */
  beforeCommit?: (stats: { plaintextBytes: number }) => Promise<void> | void
}

/**
 * Encrypt a stream into destPath. Data goes to a temporary ".partial" file
 * next to it, which is renamed only after everything succeeded, so destPath
 * never holds a partial backup. Refuses to overwrite an existing destPath.
 * Returns the number of plaintext bytes.
 */
export async function encryptToFile(
  source: Readable,
  destPath: string,
  key: Buffer,
  options: EncryptToFileOptions = {},
): Promise<number> {
  assertKey(key)
  if (await exists(destPath)) {
    throw new BackupCryptoError('Backup file already exists; not overwriting')
  }
  const partialPath = `${destPath}.${randomBytes(6).toString('hex')}.partial`
  let plaintextBytes = 0
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      plaintextBytes += chunk.length
      callback(null, chunk)
    },
  })

  try {
    await pipeline(
      source,
      counter,
      createEncryptStream(key),
      createWriteStream(partialPath, { flags: 'wx', mode: 0o600 }),
    )
    await options.beforeCommit?.({ plaintextBytes })
    if (await exists(destPath)) {
      throw new BackupCryptoError('Backup file already exists; not overwriting')
    }
    await rename(partialPath, destPath)
    return plaintextBytes
  } catch (error) {
    await rm(partialPath, { force: true })
    throw error
  }
}

/** Encrypt an in-memory buffer into destPath (same format and guarantees). */
export async function encryptBufferToFile(
  plaintext: Buffer,
  destPath: string,
  key: Buffer,
): Promise<void> {
  await encryptToFile(Readable.from([plaintext]), destPath, key)
}

/** Stream of plaintext from an encrypted file. Authenticated only at its end. */
export function createDecryptFileStream(file: string, key: Buffer): Readable {
  const input = createReadStream(file)
  const decrypt = createDecryptStream(key)
  input.on('error', (error) => decrypt.destroy(error))
  return input.pipe(decrypt)
}

/** Decrypt and authenticate the whole file, discarding the plaintext. */
export async function verifyEncryptedFile(
  file: string,
  key: Buffer,
): Promise<number> {
  let bytes = 0
  await pipeline(
    createReadStream(file),
    createDecryptStream(key),
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length
        callback()
      },
    }),
  )
  return bytes
}

/** Decrypt a whole file into memory. Returns only after authentication passed. */
export async function decryptFileToBuffer(
  file: string,
  key: Buffer,
): Promise<Buffer> {
  const chunks: Buffer[] = []
  await pipeline(
    createReadStream(file),
    createDecryptStream(key),
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(chunk)
        callback()
      },
    }),
  )
  return Buffer.concat(chunks)
}
