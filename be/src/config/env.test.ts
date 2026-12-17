import { describe, expect, it } from 'vitest'
import {
  loadEnv,
  requireApiTokenInProduction,
  requireDatabaseUrl,
  requirePlaidConfig,
} from './env.js'

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv({})
    expect(env.PORT).toBe(3000)
    expect(env.NODE_ENV).toBe('development')
    expect(env.DATABASE_URL).toBeUndefined()
  })

  it('treats an empty variable as unset', () => {
    const env = loadEnv({
      DISCORD_WEBHOOK_URL: '',
      TOKEN_ENCRYPTION_KEY: '',
      BACKUP_ENCRYPTION_KEY: '',
      PLAID_CLIENT_ID: '',
      PLAID_SECRET: '',
      PLAID_ENV: '',
      DATABASE_URL: '',
      API_TOKEN: '',
      PORT: '',
      APP_TIMEZONE: '',
      STORAGE_LIMIT_MB: '',
    })
    expect(env.DISCORD_WEBHOOK_URL).toBeUndefined()
    expect(env.TOKEN_ENCRYPTION_KEY).toBeUndefined()
    expect(env.PLAID_ENV).toBeUndefined()
    expect(env.DATABASE_URL).toBeUndefined()
    expect(env.API_TOKEN).toBeUndefined()
    expect(env.STORAGE_LIMIT_MB).toBeUndefined()
    // Defaults still apply to an empty value.
    expect(env.PORT).toBe(3000)
    expect(env.APP_TIMEZONE).toBe('America/New_York')
  })

  it('still rejects a bad non-empty value, by name only', () => {
    expect(() => loadEnv({ DISCORD_WEBHOOK_URL: 'nope' })).toThrow(
      /DISCORD_WEBHOOK_URL/,
    )
    expect(() => loadEnv({ PLAID_ENV: ' ' })).toThrow(/PLAID_ENV/)
  })

  it('coerces PORT to a number', () => {
    expect(loadEnv({ PORT: '8080' }).PORT).toBe(8080)
  })

  it('names the bad variable without echoing its value', () => {
    const secret = 'not-a-url-but-pretend-secret'
    let message = ''
    try {
      loadEnv({ DATABASE_URL: secret })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('DATABASE_URL')
    expect(message).not.toContain(secret)
  })
})

describe('requireDatabaseUrl', () => {
  it('throws when DATABASE_URL is missing', () => {
    expect(() => requireDatabaseUrl(loadEnv({}))).toThrow(
      'DATABASE_URL is not set',
    )
  })
})

describe('Plaid config', () => {
  it('is optional for loadEnv', () => {
    const env = loadEnv({})
    expect(env.PLAID_CLIENT_ID).toBeUndefined()
    expect(env.PLAID_SECRET).toBeUndefined()
    expect(env.PLAID_ENV).toBeUndefined()
  })

  it('rejects a bad PLAID_ENV by name without echoing the value', () => {
    const bad = 'not-an-env-pretend-secret'
    let message = ''
    try {
      loadEnv({ PLAID_ENV: bad })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('PLAID_ENV')
    expect(message).not.toContain(bad)
  })

  it('requirePlaidConfig names each missing variable only', () => {
    expect(() => requirePlaidConfig(loadEnv({}))).toThrow(
      'PLAID_CLIENT_ID is not set',
    )
    expect(() =>
      requirePlaidConfig(loadEnv({ PLAID_CLIENT_ID: 'fake-id' })),
    ).toThrow('PLAID_SECRET is not set')
    expect(() =>
      requirePlaidConfig(
        loadEnv({ PLAID_CLIENT_ID: 'fake-id', PLAID_SECRET: 'fake-secret' }),
      ),
    ).toThrow('PLAID_ENV is not set')
  })

  it('returns the config when all three are set', () => {
    const config = requirePlaidConfig(
      loadEnv({
        PLAID_CLIENT_ID: 'fake-id',
        PLAID_SECRET: 'fake-secret',
        PLAID_ENV: 'sandbox',
      }),
    )
    expect(config).toEqual({
      clientId: 'fake-id',
      secret: 'fake-secret',
      env: 'sandbox',
    })
  })
})

describe('HOST, APP_TIMEZONE, and API_TOKEN', () => {
  it('defaults to loopback and New York time', () => {
    const env = loadEnv({})
    expect(env.HOST).toBe('127.0.0.1')
    expect(env.APP_TIMEZONE).toBe('America/New_York')
    expect(env.API_TOKEN).toBeUndefined()
  })

  it('accepts a real IANA zone and rejects anything else', () => {
    expect(loadEnv({ APP_TIMEZONE: 'Asia/Tokyo' }).APP_TIMEZONE).toBe(
      'Asia/Tokyo',
    )
    expect(() => loadEnv({ APP_TIMEZONE: 'Mars/Olympus' })).toThrow(
      /APP_TIMEZONE/,
    )
  })

  it('requires a long API_TOKEN when set, without echoing it', () => {
    const short = 'short-secret-token'
    let message = ''
    try {
      loadEnv({ API_TOKEN: short })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('API_TOKEN')
    expect(message).not.toContain(short)
    expect(loadEnv({ API_TOKEN: 'x'.repeat(32) }).API_TOKEN).toBe(
      'x'.repeat(32),
    )
  })

  it('requires API_TOKEN in production only', () => {
    expect(() =>
      requireApiTokenInProduction(loadEnv({ NODE_ENV: 'production' })),
    ).toThrow(/API_TOKEN is not set/)
    expect(
      requireApiTokenInProduction(loadEnv({ NODE_ENV: 'development' })),
    ).toBe(undefined)
    const token = 'y'.repeat(40)
    expect(
      requireApiTokenInProduction(
        loadEnv({ NODE_ENV: 'production', API_TOKEN: token }),
      ),
    ).toBe(token)
  })
})
