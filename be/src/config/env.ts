import { isAbsolute, win32 } from 'node:path'
import { z } from 'zod'
import { isDiscordWebhookUrl } from '../alerts/discord.js'

/** AES-256 needs exactly 32 key bytes. */
export const TOKEN_ENCRYPTION_KEY_BYTES = 32

/**
 * True when value is canonical base64 that decodes to exactly 32 bytes.
 * Node's decoder silently skips invalid characters, so the re-encode check
 * rejects anything that isn't strict base64.
 */
function isValidKey(value: string): boolean {
  const bytes = Buffer.from(value, 'base64')
  return (
    bytes.length === TOKEN_ENCRYPTION_KEY_BYTES &&
    bytes.toString('base64') === value
  )
}

export const DEFAULT_APP_TIMEZONE = 'America/New_York'
export const MIN_API_TOKEN_LENGTH = 32

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Interface the server listens on. Loopback by default. */
  HOST: z.string().min(1).default('127.0.0.1'),
  /**
   * IANA time zone used only to bucket a timestamp into a day or month
   * ("today", "this month", the day a snapshot belongs to). The database
   * stays UTC, and plain date columns are used as stored.
   */
  APP_TIMEZONE: z
    .string()
    .default(DEFAULT_APP_TIMEZONE)
    .refine(isValidTimeZone, { message: 'must be an IANA time zone name' }),
  /**
   * Bearer token for /api. Optional here (and in tests); required when
   * NODE_ENV=production (see requireApiTokenInProduction). At least 32
   * characters. Never printed.
   */
  API_TOKEN: z
    .string()
    .min(MIN_API_TOKEN_LENGTH, {
      message: `must be at least ${MIN_API_TOKEN_LENGTH} characters`,
    })
    .optional(),
  /**
   * Local development only. "true" lets /api accept a request with NO token
   * (the unlock screen with an empty field), but only if NODE_ENV is
   * "development", HOST is a loopback address, and the request itself comes
   * from loopback with a localhost Host header (see devEmptyTokenEnabled and
   * http/auth.ts). Anything else, including no value, keeps the token
   * required. Never set it on a server.
   */
  DEV_ALLOW_EMPTY_TOKEN: z.string().optional(),
  DATABASE_URL: z.url().optional(),
  /**
   * Base64 key for Plaid access token encryption (security/tokenCrypto.ts).
   * Optional here so the server and tests can start without it; code that
   * encrypts or decrypts calls requireTokenEncryptionKey().
   */
  TOKEN_ENCRYPTION_KEY: z
    .string()
    .refine(isValidKey, {
      message: `must be base64 that decodes to exactly ${TOKEN_ENCRYPTION_KEY_BYTES} bytes`,
    })
    .optional(),
  /**
   * Plaid API credentials, needed only by the sync script. Optional here so
   * the server and CI start without them; sync:plaid calls requirePlaidConfig().
   */
  PLAID_CLIENT_ID: z.string().min(1).optional(),
  PLAID_SECRET: z.string().min(1).optional(),
  PLAID_ENV: z.enum(['sandbox', 'production']).optional(),
  /**
   * Backup settings, used only by the backup and restore scripts. Kept as
   * plain optional strings so a bad backup key never stops the server;
   * requireBackupEncryptionKey() and requirePgDockerImage() validate them
   * when a backup script starts.
   */
  BACKUP_ENCRYPTION_KEY: z.string().optional(),
  BACKUP_DIR: z.string().optional(),
  PG_DOCKER_IMAGE: z.string().optional(),
  /**
   * How backup:db runs pg_dump: "docker" (the default: in a throwaway
   * postgres container, for a PC with Docker) or "local" (pg_dump is on PATH,
   * as in the jobs image, which has no Docker). Validated when backup:db
   * starts (requirePgDumpMode).
   */
  PG_DUMP_MODE: z.string().optional(),
  /**
   * Which backup kinds alerts:check-stale expects: "db,tokens" (the
   * default), "db", or "tokens". The jobs container has no token files, so
   * it sets "db". A plain optional string: a bad value is ignored by the
   * check (naming the variable) and never stops it.
   */
  BACKUP_KINDS_EXPECTED: z.string().optional(),
  /**
   * Offsite backup copies (backup:offsite, restore:check --offsite). Plain
   * optional strings, validated by requireOffsiteConfig() when a script
   * starts. OFFSITE_REMOTE is the name of a remote in the rclone config
   * (any provider rclone supports); setting it also switches on the
   * offsite_copy_too_old check, so set it only after the first successful
   * upload. OFFSITE_RCLONE_CONFIG is the path of the rclone config file,
   * which holds the login token: never in the repository, never printed.
   */
  OFFSITE_REMOTE: z.string().optional(),
  OFFSITE_PATH: z.string().optional(),
  OFFSITE_RCLONE_CONFIG: z.string().optional(),
  OFFSITE_RCLONE_BIN: z.string().optional(),
  /**
   * Discord webhook for sync:all failure alerts. Optional; checked only when
   * set. Holds a secret token, so it is never printed.
   */
  DISCORD_WEBHOOK_URL: z
    .string()
    .refine(isDiscordWebhookUrl, {
      message: 'must be an https Discord webhook URL',
    })
    .optional(),
  /**
   * Other alert settings. Plain optional strings: src/alerts/config.ts
   * validates them and ignores a bad value (naming the variable, never
   * printing its value), so a typo here can never stop the server.
   * DISCORD_WEBHOOK_URL_P1: a separate channel for P1 alerts.
   * DISCORD_P1_MENTION: a Discord user id to ping on P1 only.
   * ALERT_SEND_SUMMARY: "true" turns on the P4 run summary.
   */
  DISCORD_WEBHOOK_URL_P1: z.string().optional(),
  /**
   * Limits for the weekly P3 checks in alerts:check-stale, set by hand from
   * your plans (never guessed in code). Plain optional strings: a bad value
   * is ignored by the check (naming the variable) and never stops startup.
   * STORAGE_LIMIT_MB: database storage limit, in megabytes.
   * PLAID_ITEM_LIMIT: how many institutions your Plaid plan allows.
   */
  STORAGE_LIMIT_MB: z.string().optional(),
  PLAID_ITEM_LIMIT: z.string().optional(),
  DISCORD_P1_MENTION: z.string().optional(),
  ALERT_SEND_SUMMARY: z.string().optional(),
})

export type Env = z.infer<typeof envSchema>

/**
 * Parse and validate environment variables. Error messages name the variable
 * only; values are never included, so secrets can't leak into logs.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // An empty variable counts as unset. Docker Compose and .env.example files
  // pass "NAME=" for settings that are not used, and the schema would
  // otherwise reject an empty string for the ones that are validated.
  const present = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== ''),
  )
  const result = envSchema.safeParse(present)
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

export const DEFAULT_OFFSITE_PATH = 'pfd-backups'

export interface OffsiteConfig {
  /** Remote name from the rclone config, without the colon. */
  remote: string
  /** Folder under the remote's root; holds db/ and tokens/. */
  path: string
  /** Absolute path of the rclone config file. */
  configFile: string
  /** The rclone program: a name on PATH or a full path. */
  bin: string
}

/** True when OFFSITE_REMOTE is set (offsite copies are switched on). */
export function isOffsiteEnabled(env: Pick<Env, 'OFFSITE_REMOTE'>): boolean {
  return (env.OFFSITE_REMOTE?.trim() ?? '') !== ''
}

/**
 * The offsite settings, checked. Messages name the variable only, never the
 * value, because a path or a name here can be personal.
 */
export function requireOffsiteConfig(env: Env): OffsiteConfig {
  const remote = env.OFFSITE_REMOTE?.trim()
  if (!remote) throw new Error('OFFSITE_REMOTE is not set')
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(remote)) {
    throw new Error(
      'OFFSITE_REMOTE must be a remote name: letters, digits, _ or - only (no colon)',
    )
  }
  const folder = env.OFFSITE_PATH?.trim() || DEFAULT_OFFSITE_PATH
  const segments = folder.split('/')
  if (
    !segments.every(
      (part) => /^[A-Za-z0-9._-]+$/.test(part) && part !== '.' && part !== '..',
    )
  ) {
    throw new Error(
      'OFFSITE_PATH must be a relative folder: letters, digits, . _ - and / only, no empty or .. parts',
    )
  }
  const configFile = env.OFFSITE_RCLONE_CONFIG?.trim()
  if (!configFile) throw new Error('OFFSITE_RCLONE_CONFIG is not set')
  if (!isAbsolute(configFile) && !win32.isAbsolute(configFile)) {
    throw new Error('OFFSITE_RCLONE_CONFIG must be an absolute path')
  }
  const bin = env.OFFSITE_RCLONE_BIN?.trim() || 'rclone'
  if (/[\s"']/.test(bin) && !isAbsolute(bin) && !win32.isAbsolute(bin)) {
    throw new Error('OFFSITE_RCLONE_BIN must be a program name or a full path')
  }
  return { remote, path: folder, configFile, bin }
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

export interface PlaidConfig {
  clientId: string
  secret: string
  env: 'sandbox' | 'production'
}

/** Return the Plaid credentials, or throw naming the first missing variable. */
export function requirePlaidConfig(env: Env): PlaidConfig {
  if (!env.PLAID_CLIENT_ID) throw new Error('PLAID_CLIENT_ID is not set')
  if (!env.PLAID_SECRET) throw new Error('PLAID_SECRET is not set')
  if (!env.PLAID_ENV) throw new Error('PLAID_ENV is not set')
  return {
    clientId: env.PLAID_CLIENT_ID,
    secret: env.PLAID_SECRET,
    env: env.PLAID_ENV,
  }
}

/**
 * Return BACKUP_ENCRYPTION_KEY as key bytes. Throws (naming the variable,
 * never the value) if it is unset, isn't base64 for exactly 32 bytes, or is
 * the same key as TOKEN_ENCRYPTION_KEY.
 */
export function requireBackupEncryptionKey(env: Env): Buffer {
  const value = env.BACKUP_ENCRYPTION_KEY
  if (!value) throw new Error('BACKUP_ENCRYPTION_KEY is not set')
  if (!isValidKey(value)) {
    throw new Error(
      `BACKUP_ENCRYPTION_KEY must be base64 that decodes to exactly ${TOKEN_ENCRYPTION_KEY_BYTES} bytes`,
    )
  }
  const key = Buffer.from(value, 'base64')
  if (
    env.TOKEN_ENCRYPTION_KEY &&
    Buffer.from(env.TOKEN_ENCRYPTION_KEY, 'base64').equals(key)
  ) {
    throw new Error(
      'BACKUP_ENCRYPTION_KEY must be different from TOKEN_ENCRYPTION_KEY',
    )
  }
  return key
}

export const DEFAULT_PG_DOCKER_IMAGE = 'postgres:18'

export type PgDumpMode = 'docker' | 'local'

/** PG_DUMP_MODE: "docker" (default) or "local". Anything else is an error. */
export function requirePgDumpMode(env: Env): PgDumpMode {
  const mode = env.PG_DUMP_MODE?.trim() || 'docker'
  if (mode !== 'docker' && mode !== 'local') {
    throw new Error('PG_DUMP_MODE must be docker or local')
  }
  return mode
}

/**
 * PG_DOCKER_IMAGE, or postgres:18. Must look like an image reference, so it
 * can't be read as a docker option.
 */
export function requirePgDockerImage(env: Env): string {
  const image = env.PG_DOCKER_IMAGE?.trim() || DEFAULT_PG_DOCKER_IMAGE
  if (!/^[A-Za-z0-9][A-Za-z0-9._/:@-]*$/.test(image)) {
    throw new Error(
      'PG_DOCKER_IMAGE must be a Docker image name like postgres:18',
    )
  }
  return image
}

/** True for a loopback interface: 127.x.x.x, ::1, or the name localhost. */
export function isLoopbackHost(host: string): boolean {
  const h = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h)
}

/**
 * Whether the empty-token development bypass is switched on at all. All three
 * must hold: DEV_ALLOW_EMPTY_TOKEN is exactly "true", NODE_ENV is exactly
 * "development", and the server listens on loopback only. Production and test
 * can never turn it on, whatever else is set. (The per-request checks in
 * http/auth.ts then apply on top of this.)
 */
export function devEmptyTokenEnabled(env: Env): boolean {
  return (
    env.DEV_ALLOW_EMPTY_TOKEN === 'true' &&
    env.NODE_ENV === 'development' &&
    isLoopbackHost(env.HOST)
  )
}

/**
 * Return API_TOKEN (or undefined if unset). In production a token is
 * required: throw, naming the variable only, so startup fails.
 */
export function requireApiTokenInProduction(env: Env): string | undefined {
  if (env.NODE_ENV === 'production' && !env.API_TOKEN) {
    throw new Error('API_TOKEN is not set (required when NODE_ENV=production)')
  }
  return env.API_TOKEN
}
