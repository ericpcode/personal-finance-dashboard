import { describe, expect, it } from 'vitest'
import { loadEnv, requireDatabaseUrl } from './env.js'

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
