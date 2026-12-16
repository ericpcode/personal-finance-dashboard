import { PlaidError, PlaidTimeoutError } from 'plaid'
import { describe, expect, it } from 'vitest'
import type { PlaidSyncClient } from './client.js'
import { LocalSyncError } from './errors.js'
import { isTransientError, withRetries } from './retry.js'

const http = (statusCode: number, code = 'SOME_CODE') =>
  new PlaidError({ statusCode, body: { error_code: code } })

describe('isTransientError', () => {
  it('retries 429, 5xx, timeouts, and network failures', () => {
    expect(isTransientError(http(429, 'RATE_LIMIT_EXCEEDED'))).toBe(true)
    expect(isTransientError(http(500, 'INTERNAL_SERVER_ERROR'))).toBe(true)
    expect(isTransientError(http(503))).toBe(true)
    expect(isTransientError(new PlaidTimeoutError('timeout'))).toBe(true)
    expect(isTransientError(new PlaidError({ message: 'no response' }))).toBe(
      true,
    )
    const reset = Object.assign(new Error('socket'), { code: 'ECONNRESET' })
    expect(isTransientError(reset)).toBe(true)
    expect(
      isTransientError(new TypeError('fetch failed', { cause: reset })),
    ).toBe(true)
  })

  it('never retries permanent codes, 4xx, or local errors', () => {
    expect(isTransientError(http(400, 'ITEM_LOGIN_REQUIRED'))).toBe(false)
    // Even if Plaid sent a permanent code with a 5xx status.
    expect(isTransientError(http(500, 'ITEM_LOGIN_REQUIRED'))).toBe(false)
    expect(isTransientError(http(400, 'INVALID_ACCESS_TOKEN'))).toBe(false)
    expect(isTransientError(http(400, 'PRODUCT_NOT_READY'))).toBe(false)
    expect(
      isTransientError(
        http(400, 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'),
      ),
    ).toBe(false)
    expect(isTransientError(http(400, 'INSTITUTION_DOWN'))).toBe(false)
    expect(isTransientError(new LocalSyncError('UNKNOWN_ACCOUNT'))).toBe(false)
    expect(isTransientError(new Error('database error'))).toBe(false)
    expect(isTransientError(null)).toBe(false)
    expect(isTransientError('string')).toBe(false)
  })
})

describe('withRetries', () => {
  function fake(failures: Record<string, unknown[]>) {
    const calls: string[] = []
    const plaid = {
      accounts: {
        get: async ({ access_token }: { access_token: string }) => {
          calls.push(access_token)
          const next = failures[access_token]?.shift()
          if (next) throw next
          return { ok: access_token }
        },
      },
      transactions: {
        sync: async ({ access_token }: { access_token: string }) => {
          calls.push(`sync:${access_token}`)
          const next = failures[`sync:${access_token}`]?.shift()
          if (next) throw next
          return { ok: true }
        },
      },
      investments: {},
    }
    return { plaid: plaid as unknown as PlaidSyncClient, calls }
  }

  const noSleep = { sleep: async () => {}, baseDelayMs: 10 }

  it('retries with exponential backoff and returns the result', async () => {
    const sleeps: number[] = []
    const { plaid, calls } = fake({ a: [http(503), http(502)] })
    const { client, stats } = withRetries(plaid, {
      baseDelayMs: 10,
      sleep: async (ms) => {
        sleeps.push(ms)
      },
    })
    await expect(client.accounts.get({ access_token: 'a' })).resolves.toEqual({
      ok: 'a',
    })
    expect(calls).toEqual(['a', 'a', 'a'])
    expect(sleeps).toEqual([10, 20])
    expect(stats.retries).toBe(2)
  })

  it('shares the budget of 2 retries across one institution’s calls', async () => {
    const { plaid, calls } = fake({
      a: [http(503)],
      'sync:a': [http(503), http(503)],
    })
    const { client, stats } = withRetries(plaid, noSleep)
    await client.accounts.get({ access_token: 'a' })
    await expect(
      client.transactions.sync({ access_token: 'a' }),
    ).rejects.toBeInstanceOf(PlaidError)
    expect(calls).toEqual(['a', 'a', 'sync:a', 'sync:a'])
    expect(stats.retries).toBe(2)
  })

  it('keeps separate budgets per institution', async () => {
    const { plaid } = fake({
      a: [http(503), http(503)],
      b: [http(503), http(503)],
    })
    const { client, stats } = withRetries(plaid, noSleep)
    await client.accounts.get({ access_token: 'a' })
    await client.accounts.get({ access_token: 'b' })
    expect(stats.retries).toBe(4)
  })

  it('does not retry a permanent error', async () => {
    const { plaid, calls } = fake({ a: [http(400, 'ITEM_LOGIN_REQUIRED')] })
    const { client, stats } = withRetries(plaid, noSleep)
    await expect(client.accounts.get({ access_token: 'a' })).rejects.toThrow()
    expect(calls).toEqual(['a'])
    expect(stats.retries).toBe(0)
  })

  it('rethrows the original error after the last retry', async () => {
    const last = http(500, 'INTERNAL_SERVER_ERROR')
    const { plaid } = fake({ a: [http(500), http(500), last] })
    const { client } = withRetries(plaid, noSleep)
    await expect(client.accounts.get({ access_token: 'a' })).rejects.toBe(last)
  })
})
