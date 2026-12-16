import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadEnv, requireTokenEncryptionKey } from '../config/env.js'
import { createTokenCrypto, decryptToken, encryptToken } from './tokenCrypto.js'

// Fixed, obviously fake 32-byte test keys. Never real keys.
const FAKE_KEY = Buffer.from('fake-test-key-do-not-use-0000000', 'utf8')
const OTHER_FAKE_KEY = Buffer.from('fake-test-key-do-not-use-1111111', 'utf8')
const FAKE_KEY_BASE64 = FAKE_KEY.toString('base64')

const FAKE_TOKEN = 'access-sandbox-fake-token-0000'
const FAKE_ITEM_ID = 'fake-plaid-item-0001'

const fakeCrypto = createTokenCrypto(FAKE_KEY)

/** Replace one base64 part of a payload with a modified copy of its bytes. */
function tamperPart(payload: string, index: number): string {
  const parts = payload.split(':')
  const bytes = Buffer.from(parts[index] ?? '', 'base64')
  bytes[0] = (bytes[0] ?? 0) ^ 0x01
  parts[index] = bytes.toString('base64')
  return parts.join(':')
}

describe('createTokenCrypto', () => {
  it('round-trips a token', () => {
    const payload = fakeCrypto.encryptToken(FAKE_TOKEN)
    expect(fakeCrypto.decryptToken(payload)).toBe(FAKE_TOKEN)
  })

  it('round-trips a token with AAD', () => {
    const payload = fakeCrypto.encryptToken(FAKE_TOKEN, FAKE_ITEM_ID)
    expect(fakeCrypto.decryptToken(payload, FAKE_ITEM_ID)).toBe(FAKE_TOKEN)
  })

  it('produces a v1 payload with base64 parts and no plaintext', () => {
    const payload = fakeCrypto.encryptToken(FAKE_TOKEN)
    const parts = payload.split(':')
    expect(parts).toHaveLength(4)
    expect(parts[0]).toBe('v1')
    expect(Buffer.from(parts[1] ?? '', 'base64')).toHaveLength(12)
    expect(Buffer.from(parts[2] ?? '', 'base64')).toHaveLength(16)
    expect(payload).not.toContain(FAKE_TOKEN)
  })

  it('uses a different IV each time', () => {
    const first = fakeCrypto.encryptToken(FAKE_TOKEN)
    const second = fakeCrypto.encryptToken(FAKE_TOKEN)
    expect(first.split(':')[1]).not.toBe(second.split(':')[1])
    expect(first).not.toBe(second)
  })

  it('fails with the wrong key', () => {
    const payload = fakeCrypto.encryptToken(FAKE_TOKEN)
    expect(() =>
      createTokenCrypto(OTHER_FAKE_KEY).decryptToken(payload),
    ).toThrow('Token decryption failed')
  })

  it('fails when the ciphertext is tampered with', () => {
    const payload = fakeCrypto.encryptToken(FAKE_TOKEN)
    expect(() => fakeCrypto.decryptToken(tamperPart(payload, 3))).toThrow(
      'Token decryption failed',
    )
  })

  it('fails when the auth tag or IV is tampered with', () => {
    const payload = fakeCrypto.encryptToken(FAKE_TOKEN)
    expect(() => fakeCrypto.decryptToken(tamperPart(payload, 2))).toThrow(
      'Token decryption failed',
    )
    expect(() => fakeCrypto.decryptToken(tamperPart(payload, 1))).toThrow(
      'Token decryption failed',
    )
  })

  it('fails with the wrong AAD or a missing AAD', () => {
    const payload = fakeCrypto.encryptToken(FAKE_TOKEN, FAKE_ITEM_ID)
    expect(() =>
      fakeCrypto.decryptToken(payload, 'fake-plaid-item-0002'),
    ).toThrow('Token decryption failed')
    expect(() => fakeCrypto.decryptToken(payload)).toThrow(
      'Token decryption failed',
    )
  })

  it('fails with AAD when none was used to encrypt', () => {
    const payload = fakeCrypto.encryptToken(FAKE_TOKEN)
    expect(() => fakeCrypto.decryptToken(payload, FAKE_ITEM_ID)).toThrow(
      'Token decryption failed',
    )
  })

  it.each([
    ['empty string', ''],
    ['no separators', 'not-a-payload'],
    ['too few parts', 'v1:AAAA:AAAA'],
    ['too many parts', 'v1:AAAA:AAAA:AAAA:AAAA'],
    ['invalid base64', 'v1:!!!!:????:####'],
    ['wrong IV length', `v1:AAAA:${'A'.repeat(22)}==:AAAA`],
  ])('rejects a malformed payload (%s)', (_label, payload) => {
    expect(() => fakeCrypto.decryptToken(payload)).toThrow(
      'Malformed token payload',
    )
  })

  it('rejects an IV with non-canonical base64', () => {
    const payload = fakeCrypto.encryptToken(FAKE_TOKEN)
    const parts = payload.split(':')
    parts[1] = `${parts[1]}!`
    expect(() => fakeCrypto.decryptToken(parts.join(':'))).toThrow(
      'Malformed token payload',
    )
  })

  it('rejects an unsupported version', () => {
    const payload = fakeCrypto.encryptToken(FAKE_TOKEN).replace(/^v1:/, 'v2:')
    expect(() => fakeCrypto.decryptToken(payload)).toThrow(
      'Unsupported token payload version',
    )
  })

  it('does not include the payload in error messages', () => {
    const payload = tamperPart(fakeCrypto.encryptToken(FAKE_TOKEN), 3)
    let message = ''
    try {
      fakeCrypto.decryptToken(payload)
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toBe('Token decryption failed')
    expect(message).not.toContain(payload.split(':')[3])
  })

  it('rejects a key that is not 32 bytes', () => {
    expect(() => createTokenCrypto(Buffer.alloc(16))).toThrow(
      'Token encryption key must be exactly 32 bytes',
    )
  })
})

describe('encryptToken and decryptToken (key from env)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('round-trips with TOKEN_ENCRYPTION_KEY', () => {
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', FAKE_KEY_BASE64)
    const payload = encryptToken(FAKE_TOKEN, FAKE_ITEM_ID)
    expect(decryptToken(payload, FAKE_ITEM_ID)).toBe(FAKE_TOKEN)
    // Same key, so the explicitly keyed functions agree.
    expect(fakeCrypto.decryptToken(payload, FAKE_ITEM_ID)).toBe(FAKE_TOKEN)
  })

  it('throws a clear error when TOKEN_ENCRYPTION_KEY is missing', () => {
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', undefined)
    expect(() => encryptToken(FAKE_TOKEN)).toThrow(
      'TOKEN_ENCRYPTION_KEY is not set',
    )
  })
})

describe('TOKEN_ENCRYPTION_KEY validation', () => {
  it('accepts a base64 key that decodes to 32 bytes', () => {
    const env = loadEnv({ TOKEN_ENCRYPTION_KEY: FAKE_KEY_BASE64 })
    expect(requireTokenEncryptionKey(env).equals(FAKE_KEY)).toBe(true)
  })

  it('throws when the key is missing', () => {
    expect(() => requireTokenEncryptionKey(loadEnv({}))).toThrow(
      'TOKEN_ENCRYPTION_KEY is not set',
    )
  })

  it.each([
    ['too short', Buffer.from('fake-short-key', 'utf8').toString('base64')],
    [
      'too long',
      Buffer.from('fake-test-key-do-not-use-0000000-extra', 'utf8').toString(
        'base64',
      ),
    ],
    ['not base64', 'fake key with spaces and symbols!!'],
    ['base64 with stray characters', `${FAKE_KEY_BASE64}!`],
  ])('rejects a key that is %s without printing it', (_label, value) => {
    let message = ''
    try {
      loadEnv({ TOKEN_ENCRYPTION_KEY: value })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('TOKEN_ENCRYPTION_KEY')
    expect(message).toContain('exactly 32 bytes')
    expect(message).not.toContain(value)
  })
})
