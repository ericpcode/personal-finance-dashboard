/**
 * Encryption for Plaid access tokens at rest, using Node's built-in crypto.
 *
 * - AES-256-GCM with a random 12-byte IV per encryption and a 16-byte tag.
 * - Payload: "v1:<iv>:<authTag>:<ciphertext>", each part base64. The version
 *   prefix leaves room for key rotation later; only v1 exists today.
 * - Optional AAD (pass the row's plaid_item_id) is authenticated but not
 *   stored, so a payload copied to another row fails to decrypt. An empty AAD
 *   string is the same as no AAD.
 *
 * Errors never include plaintext, keys, or payloads, and nothing here logs.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import {
  loadEnv,
  requireTokenEncryptionKey,
  TOKEN_ENCRYPTION_KEY_BYTES,
} from '../config/env.js'

const ALGORITHM = 'aes-256-gcm'
const VERSION = 'v1'
const IV_BYTES = 12
const AUTH_TAG_BYTES = 16

export interface TokenCrypto {
  encryptToken(plaintext: string, aad?: string): string
  decryptToken(payload: string, aad?: string): string
}

/** Decode canonical base64 only; returns null for anything else. */
function decodeBase64(part: string): Buffer | null {
  const bytes = Buffer.from(part, 'base64')
  return bytes.toString('base64') === part ? bytes : null
}

/** Build encrypt/decrypt functions bound to one 32-byte key. */
export function createTokenCrypto(key: Buffer): TokenCrypto {
  if (key.length !== TOKEN_ENCRYPTION_KEY_BYTES) {
    throw new Error(
      `Token encryption key must be exactly ${TOKEN_ENCRYPTION_KEY_BYTES} bytes`,
    )
  }

  return {
    encryptToken(plaintext, aad) {
      const iv = randomBytes(IV_BYTES)
      const cipher = createCipheriv(ALGORITHM, key, iv, {
        authTagLength: AUTH_TAG_BYTES,
      })
      if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'))
      const ciphertext = Buffer.concat([
        cipher.update(plaintext, 'utf8'),
        cipher.final(),
      ])
      const authTag = cipher.getAuthTag()
      return [
        VERSION,
        iv.toString('base64'),
        authTag.toString('base64'),
        ciphertext.toString('base64'),
      ].join(':')
    },

    decryptToken(payload, aad) {
      const parts = payload.split(':')
      if (parts.length !== 4) {
        throw new Error('Malformed token payload')
      }
      const [version, ivPart, tagPart, ciphertextPart] = parts as [
        string,
        string,
        string,
        string,
      ]
      if (version !== VERSION) {
        throw new Error('Unsupported token payload version')
      }
      const iv = decodeBase64(ivPart)
      const authTag = decodeBase64(tagPart)
      const ciphertext = decodeBase64(ciphertextPart)
      if (
        iv?.length !== IV_BYTES ||
        authTag?.length !== AUTH_TAG_BYTES ||
        !ciphertext
      ) {
        throw new Error('Malformed token payload')
      }

      try {
        const decipher = createDecipheriv(ALGORITHM, key, iv, {
          authTagLength: AUTH_TAG_BYTES,
        })
        decipher.setAuthTag(authTag)
        if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'))
        return Buffer.concat([
          decipher.update(ciphertext),
          decipher.final(),
        ]).toString('utf8')
      } catch {
        // Wrong key, wrong AAD, or tampered data. Don't pass on the cause.
        throw new Error('Token decryption failed')
      }
    },
  }
}

/** Key from TOKEN_ENCRYPTION_KEY, read at call time. */
function cryptoFromEnv(): TokenCrypto {
  return createTokenCrypto(requireTokenEncryptionKey(loadEnv()))
}

/** Encrypt with the key from TOKEN_ENCRYPTION_KEY. */
export function encryptToken(plaintext: string, aad?: string): string {
  return cryptoFromEnv().encryptToken(plaintext, aad)
}

/** Decrypt with the key from TOKEN_ENCRYPTION_KEY. */
export function decryptToken(payload: string, aad?: string): string {
  return cryptoFromEnv().decryptToken(payload, aad)
}
