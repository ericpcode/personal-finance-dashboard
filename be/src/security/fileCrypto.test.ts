import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  AUTH_FAILED_MESSAGE,
  BackupCryptoError,
  createDecryptStream,
  createEncryptStream,
  decryptFileToBuffer,
  encryptBufferToFile,
  encryptToFile,
  HEADER_BYTES,
  verifyEncryptedFile,
} from './fileCrypto.js'

// Obviously fake keys. Never real ones.
const KEY = Buffer.alloc(32, 7)
const OTHER_KEY = Buffer.alloc(32, 9)

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'pfd-filecrypto-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** Plaintext big enough to span many stream chunks. */
function bigPlaintext(): Buffer {
  const out = Buffer.alloc(300_000)
  for (let i = 0; i < out.length; i++) out[i] = (i * 31) % 251
  return out
}

async function encryptedFile(plaintext: Buffer, key = KEY): Promise<string> {
  const file = path.join(dir, 'test.dump.enc')
  await encryptBufferToFile(plaintext, file, key)
  return file
}

async function expectCryptoError(promise: Promise<unknown>, message: RegExp) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(BackupCryptoError)
  expect((error as Error).message).toMatch(message)
}

describe('file encryption round trip', () => {
  it('decrypts to the original bytes', async () => {
    const plaintext = bigPlaintext()
    const file = await encryptedFile(plaintext)
    expect(await decryptFileToBuffer(file, KEY)).toEqual(plaintext)
    expect(await verifyEncryptedFile(file, KEY)).toBe(plaintext.length)
  })

  it('handles empty plaintext', async () => {
    const file = await encryptedFile(Buffer.alloc(0))
    expect(await decryptFileToBuffer(file, KEY)).toEqual(Buffer.alloc(0))
  })

  it('decrypts when the input arrives one byte at a time', async () => {
    const plaintext = Buffer.from('fake dump contents for a chunking test')
    const encrypted = await readFile(await encryptedFile(plaintext))
    const bytes = [...encrypted].map((b) => Buffer.from([b]))
    const chunks: Buffer[] = []
    const out = Readable.from(bytes).pipe(createDecryptStream(KEY))
    for await (const chunk of out) chunks.push(chunk as Buffer)
    expect(Buffer.concat(chunks)).toEqual(plaintext)
  })

  it('uses a fresh IV, so equal inputs encrypt differently', async () => {
    const plaintext = Buffer.from('same input')
    const a = await readFile(await encryptedFile(plaintext))
    await rm(path.join(dir, 'test.dump.enc'))
    const b = await readFile(await encryptedFile(plaintext))
    expect(a.subarray(0, 8)).toEqual(b.subarray(0, 8))
    expect(a.equals(b)).toBe(false)
  })

  it('does not contain the plaintext', async () => {
    const plaintext = Buffer.from('FAKE-SECRET-ACCESS-TOKEN-0000')
    const encrypted = await readFile(await encryptedFile(plaintext))
    expect(encrypted.includes(plaintext)).toBe(false)
  })

  it('rejects a key of the wrong length', () => {
    expect(() => createEncryptStream(Buffer.alloc(16))).toThrow(
      BackupCryptoError,
    )
    expect(() => createDecryptStream(Buffer.alloc(31))).toThrow(
      BackupCryptoError,
    )
  })
})

describe('file decryption failures', () => {
  it('fails with the wrong key', async () => {
    const file = await encryptedFile(Buffer.from('fake data'))
    await expectCryptoError(
      decryptFileToBuffer(file, OTHER_KEY),
      /authentication failed/,
    )
  })

  it('fails when a ciphertext byte is changed', async () => {
    const file = await encryptedFile(bigPlaintext())
    const bytes = await readFile(file)
    bytes[HEADER_BYTES + 1000] = (bytes[HEADER_BYTES + 1000] ?? 0) ^ 0x01
    await writeFile(file, bytes)
    await expectCryptoError(
      decryptFileToBuffer(file, KEY),
      /authentication failed/,
    )
    await expectCryptoError(
      verifyEncryptedFile(file, KEY),
      /authentication failed/,
    )
  })

  it('fails when the auth tag is changed', async () => {
    const file = await encryptedFile(Buffer.from('fake data'))
    const bytes = await readFile(file)
    const last = bytes.length - 1
    bytes[last] = (bytes[last] ?? 0) ^ 0x80
    await writeFile(file, bytes)
    await expectCryptoError(
      decryptFileToBuffer(file, KEY),
      /authentication failed/,
    )
  })

  it('fails when the IV is changed', async () => {
    const file = await encryptedFile(Buffer.from('fake data'))
    const bytes = await readFile(file)
    bytes[10] = (bytes[10] ?? 0) ^ 0x01
    await writeFile(file, bytes)
    await expectCryptoError(
      decryptFileToBuffer(file, KEY),
      /authentication failed/,
    )
  })

  it('fails when the file is truncated anywhere', async () => {
    const full = await readFile(await encryptedFile(bigPlaintext()))
    const file = path.join(dir, 'cut.dump.enc')
    for (const length of [
      0,
      3,
      HEADER_BYTES - 1,
      HEADER_BYTES,
      HEADER_BYTES + 10,
      full.length - 17,
      full.length - 1,
    ]) {
      await writeFile(file, full.subarray(0, length))
      await expectCryptoError(
        decryptFileToBuffer(file, KEY),
        /empty|truncated|authentication failed/,
      )
    }
  })

  it('fails when bytes are appended', async () => {
    const file = await encryptedFile(Buffer.from('fake data'))
    await writeFile(
      file,
      Buffer.concat([await readFile(file), Buffer.from('extra')]),
    )
    await expectCryptoError(
      decryptFileToBuffer(file, KEY),
      /authentication failed/,
    )
  })

  it('rejects a wrong header', async () => {
    const file = path.join(dir, 'plain.dump.enc')
    await writeFile(file, Buffer.from('PGDMP this is not encrypted at all'))
    await expectCryptoError(decryptFileToBuffer(file, KEY), /bad header/)
  })

  it('rejects an unknown format version', async () => {
    const file = await encryptedFile(Buffer.from('fake data'))
    const bytes = await readFile(file)
    bytes[7] = 2
    await writeFile(file, bytes)
    await expectCryptoError(decryptFileToBuffer(file, KEY), /version/)
  })

  it('never puts the key in an error message', async () => {
    const file = await encryptedFile(Buffer.from('fake data'))
    const error = await decryptFileToBuffer(file, OTHER_KEY).catch(
      (e: unknown) => e as Error,
    )
    expect(error).toBeInstanceOf(Error)
    const message = (error as Error).message
    expect(message).toBe(AUTH_FAILED_MESSAGE)
    expect(message).not.toContain(OTHER_KEY.toString('base64'))
    expect(message).not.toContain(KEY.toString('base64'))
  })
})

describe('encryptToFile', () => {
  it('leaves no file behind when beforeCommit throws', async () => {
    const file = path.join(dir, 'db.dump.enc')
    await expect(
      encryptToFile(Readable.from([Buffer.from('fake')]), file, KEY, {
        beforeCommit: () => {
          throw new Error('producer failed')
        },
      }),
    ).rejects.toThrow('producer failed')
    expect(await readdir(dir)).toEqual([])
  })

  it('leaves no file behind when the source errors', async () => {
    const file = path.join(dir, 'db.dump.enc')
    const source = new Readable({
      read() {
        this.destroy(new Error('source broke'))
      },
    })
    await expect(encryptToFile(source, file, KEY)).rejects.toThrow()
    expect(await readdir(dir)).toEqual([])
  })

  it('refuses to overwrite an existing file', async () => {
    const file = path.join(dir, 'db.dump.enc')
    await writeFile(file, 'existing')
    await expect(
      encryptToFile(Readable.from([Buffer.from('new')]), file, KEY),
    ).rejects.toThrow(/already exists/)
    expect(await readFile(file, 'utf8')).toBe('existing')
  })

  it('reports the plaintext size to beforeCommit', async () => {
    const file = path.join(dir, 'db.dump.enc')
    let seen = -1
    const bytes = await encryptToFile(
      Readable.from([Buffer.from('abc'), Buffer.from('defg')]),
      file,
      KEY,
      {
        beforeCommit: ({ plaintextBytes }) => {
          seen = plaintextBytes
        },
      },
    )
    expect(seen).toBe(7)
    expect(bytes).toBe(7)
  })
})
