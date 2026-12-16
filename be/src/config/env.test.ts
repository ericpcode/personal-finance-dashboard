import { describe, expect, it } from 'vitest'
import { loadEnv, requireDatabaseUrl, requirePlaidConfig } from './env.js'

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv({})
    expect(env.PORT).toBe(3000)
    expect(env.NODE_ENV).toBe('development')
    expect(env.DATABASE_URL).toBeUndefined()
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
