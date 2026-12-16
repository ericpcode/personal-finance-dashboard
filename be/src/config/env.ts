import { z } from 'zod'

/** AES-256 needs exactly 32 key bytes. */
export const TOKEN_ENCRYPTION_KEY_BYTES = 32

/**
 * True when value is canonical base64 that decodes to exactly 32 bytes.
 * Node's decoder silently skips invalid characters, so the re-encode check
 * rejects anything that isn't strict base64.
 */
function isValidTokenKey(value: string): boolean {
  const bytes = Buffer.from(value, 'base64')
  return (
    bytes.length === TOKEN_ENCRYPTION_KEY_BYTES &&
    bytes.toString('base64') === value
  )
}

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.url().optional(),
  /**
   * Base64 key for Plaid access token encryption (security/tokenCrypto.ts).
   * Optional here so the server and tests can start without it; code that
   * encrypts or decrypts calls requireTokenEncryptionKey().
   */
  TOKEN_ENCRYPTION_KEY: z
    .string()
    .refine(isValidTokenKey, {
      message: `must be base64 that decodes to exactly ${TOKEN_ENCRYPTION_KEY_BYTES} bytes`,
    })
    .optional(),
})

export type Env = z.infer<typeof envSchema>

/**
 * Parse and validate environment variables. Error messages name the variable
 * only; values are never included, so secrets can't leak into logs.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source)
  if (!result.success) {
    // Only custom messages (written in this file) are shown, since they never
    // include the value. Other issues are reported by name alone.
    const names = result.error.issues.map((issue) => {
      const name = issue.path.join('.')
      return issue.code === 'custom' ? `${name} (${issue.message})` : name
    })
    throw new Error(`Invalid environment variables: ${names.join(', ')}`)
  }
  return result.data
}

/** Return DATABASE_URL, or throw if it isn't set. */
export function requireDatabaseUrl(env: Env): string {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set')
  }
  return env.DATABASE_URL
}

/**
 * Return TOKEN_ENCRYPTION_KEY as key bytes, or throw if it isn't set.
 * loadEnv() has already checked that it decodes to exactly 32 bytes.
 */
export function requireTokenEncryptionKey(env: Env): Buffer {
  if (!env.TOKEN_ENCRYPTION_KEY) {
    throw new Error('TOKEN_ENCRYPTION_KEY is not set')
  }
  return Buffer.from(env.TOKEN_ENCRYPTION_KEY, 'base64')
}
