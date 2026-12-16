import { describe, expect, it } from 'vitest'
import { createAlerter, createAlerterFromEnv } from './alerter.js'
import { ALERT_IDS, ALERTS } from './catalog.js'
import { readAlertConfig } from './config.js'

const MAIN = 'https://discord.com/api/webhooks/111/fake-main-token'
const P1 = 'https://discord.com/api/webhooks/222/fake-p1-token'
const USER = '123456789012345678'

type Call = { url: string; body: Record<string, unknown> }

function setup(
  env: Record<string, string>,
  respond: () => Response = () => new Response(null, { status: 204 }),
) {
  const calls: Call[] = []
  const logs: string[] = []
  const fetchFn: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) })
    return respond()
  }
  const alerter = createAlerter({
    config: readAlertConfig(env),
    log: (line) => logs.push(line),
    send: { fetch: fetchFn },
  })
  return { alerter, calls, logs }
}

describe('raise', () => {
  it('sends the alert and prints its prefixed line', async () => {
    const { alerter, calls, logs } = setup({ DISCORD_WEBHOOK_URL: MAIN })
    expect(await alerter.raise('backup_db_failed')).toBe('sent')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(MAIN)
    expect(logs).toEqual([
      '[P2] backup_db_failed: Database backup failed - alert sent',
    ])
  })

  it('sends each alert id at most once per alerter, and tells the caller', async () => {
    const { alerter, calls, logs } = setup({ DISCORD_WEBHOOK_URL: MAIN })
    expect(await alerter.raise('sync_partial_failure', { failing: 1 })).toBe(
      'sent',
    )
    expect(await alerter.raise('sync_partial_failure', { failing: 2 })).toBe(
      'duplicate',
    )
    expect(await alerter.raise('classify_errors')).toBe('sent')
    expect(calls).toHaveLength(2)
    expect(logs).toHaveLength(2)
    expect(JSON.stringify(calls[0]?.body)).toContain('"1"')
  })

  it('a duplicate that failed to send is still not retried within the run', async () => {
    const { alerter, calls } = setup(
      { DISCORD_WEBHOOK_URL: MAIN },
      () => new Response('no', { status: 500 }),
    )
    expect(await alerter.raise('classify_errors')).toBe('failed')
    expect(await alerter.raise('classify_errors')).toBe('duplicate')
    expect(calls).toHaveLength(1)
  })

  it('reports a failed send generically, without a URL or error text', async () => {
    const logs: string[] = []
    const alerter = createAlerter({
      config: readAlertConfig({ DISCORD_WEBHOOK_URL: MAIN }),
      log: (line) => logs.push(line),
      send: {
        fetch: async () => {
          throw new Error(`failed to reach ${MAIN} SECRET_ERROR_TEXT`)
        },
      },
    })
    expect(await alerter.raise('database_unreachable')).toBe('failed')
    expect(logs).toEqual([
      '[P1] database_unreachable: Database is unreachable - alert could not be sent (details hidden)',
    ])
  })

  it('never throws, even if the logger does', async () => {
    const alerter = createAlerter({
      config: readAlertConfig({ DISCORD_WEBHOOK_URL: MAIN }),
      log: () => {},
      send: { fetch: async () => new Response(null, { status: 204 }) },
    })
    await expect(alerter.raise('classify_errors')).resolves.toBe('sent')
  })
})

describe('with no webhook variables set', () => {
  it('is a clean no-op: prints one line, sends nothing, and does not fail', async () => {
    const { alerter, calls, logs } = setup({})
    for (const id of ALERT_IDS) {
      const outcome = await alerter.raise(id)
      expect(outcome).toBe(
        ALERTS[id].severity === 'P4' ? 'summary_off' : 'not_configured',
      )
    }
    expect(calls).toHaveLength(0)
    expect(logs.every((l) => l.endsWith('alert not configured'))).toBe(true)
    expect(logs).toHaveLength(ALERT_IDS.length - 1)
  })

  it('createAlerterFromEnv with an empty env does the same', async () => {
    const logs: string[] = []
    const alerter = createAlerterFromEnv((l) => logs.push(l), {})
    expect(await alerter.raise('sync_total_failure')).toBe('not_configured')
    expect(logs).toEqual([
      '[P1] sync_total_failure: Sync failed completely - alert not configured',
    ])
  })

  it('invalid webhook values count as unset, and only their names are printed', () => {
    const logs: string[] = []
    createAlerter({
      config: readAlertConfig({
        DISCORD_WEBHOOK_URL: 'https://evil.example/api/webhooks/1/SECRET_TOKEN',
        DISCORD_WEBHOOK_URL_P1:
          'http://discord.com/api/webhooks/1/SECRET_TOKEN',
      }),
      log: (l) => logs.push(l),
    })
    expect(logs).toEqual([
      'Alerts: DISCORD_WEBHOOK_URL ignored (not a valid value)',
      'Alerts: DISCORD_WEBHOOK_URL_P1 ignored (not a valid value)',
    ])
    expect(logs.join('\n')).not.toContain('SECRET_TOKEN')
  })
})

describe('routing', () => {
  const env = {
    DISCORD_WEBHOOK_URL: MAIN,
    DISCORD_WEBHOOK_URL_P1: P1,
    DISCORD_P1_MENTION: USER,
  }

  it('P1 goes to the P1 webhook and mentions the user; the rest do not', async () => {
    const { alerter, calls } = setup(env)
    await alerter.raise('backup_stale')
    await alerter.raise('backup_db_failed')
    await alerter.raise('sync_succeeded_after_retries')
    expect(calls.map((c) => c.url)).toEqual([P1, MAIN, MAIN])
    expect(calls[0]?.body).toMatchObject({
      content: `<@${USER}>`,
      allowed_mentions: { users: [USER] },
    })
    for (const call of calls.slice(1)) {
      expect(call.body).not.toHaveProperty('content')
      expect(call.body.allowed_mentions).toEqual({ parse: [] })
      expect(JSON.stringify(call.body)).not.toContain(USER)
    }
  })

  it('P1 falls back to the main webhook when it has no own channel', async () => {
    const { alerter, calls } = setup({ DISCORD_WEBHOOK_URL: MAIN })
    await alerter.raise('database_unreachable')
    expect(calls[0]?.url).toBe(MAIN)
  })
})

describe('the P4 summary', () => {
  it('is off unless ALERT_SEND_SUMMARY=true', async () => {
    const off = setup({ DISCORD_WEBHOOK_URL: MAIN })
    expect(await off.alerter.raise('run_summary', { synced: 3 })).toBe(
      'summary_off',
    )
    expect(off.calls).toHaveLength(0)
    expect(off.logs).toEqual([])

    const on = setup({ DISCORD_WEBHOOK_URL: MAIN, ALERT_SEND_SUMMARY: 'true' })
    expect(await on.alerter.raise('run_summary', { synced: 3 })).toBe('sent')
    expect(on.calls).toHaveLength(1)
    expect(on.logs[0]).toMatch(/^\[P4\] run_summary: /)
  })

  it('a suppressed summary does not use up the alert id', async () => {
    const { alerter } = setup({ DISCORD_WEBHOOK_URL: MAIN })
    expect(await alerter.raise('run_summary')).toBe('summary_off')
    expect(await alerter.raise('run_summary')).toBe('summary_off')
  })
})

describe('leak test', () => {
  const SECRETS = [
    'SECRET_INSTITUTION',
    'Acme Fake Bank',
    'SECRET_ERROR_TEXT',
    'SECRET_ACCOUNT_NAME',
    'SECRET_MERCHANT',
    'SECRET_TOKEN',
    'https://evil.example',
    'postgres://',
    '$1,234.56',
  ]

  it('nothing outside the catalog and checked counts reaches a payload or a log line', async () => {
    const webhook = 'https://discord.com/api/webhooks/333/SECRET_TOKEN'
    const calls: string[] = []
    const logs: string[] = []
    const alerter = createAlerter({
      config: readAlertConfig({
        DISCORD_WEBHOOK_URL: webhook,
        DISCORD_WEBHOOK_URL_P1: webhook,
        DISCORD_P1_MENTION: USER,
        ALERT_SEND_SUMMARY: 'true',
      }),
      log: (line) => logs.push(line),
      send: {
        fetch: async (url, init) => {
          calls.push(String(init?.body))
          if (calls.length % 2 === 0) {
            throw new Error(`${String(url)} SECRET_ERROR_TEXT Acme Fake Bank`)
          }
          return new Response('SECRET_ERROR_TEXT', { status: 500 })
        },
      },
    })
    // Every alert, with every value an attacker (or a bug) could stuff in.
    const stuffed = {
      failing: 'SECRET_INSTITUTION $1,234.56',
      total: 'Acme Fake Bank',
      attention: -5,
      retries: 'SECRET_ERROR_TEXT',
      invalidRules: { name: 'SECRET_MERCHANT' },
      synced: 'https://evil.example/x',
      added: 'postgres://u:SECRET_TOKEN@h/db',
      ageDays: 1.5,
      percentUsed: 'SECRET_ACCOUNT_NAME',
      items: ['SECRET_INSTITUTION'],
      backupKind: 'Acme Fake Bank',
      institution: 'SECRET_INSTITUTION',
      message: 'SECRET_ERROR_TEXT',
    }
    for (const id of ALERT_IDS) {
      await alerter.raise(id, stuffed as never)
    }
    expect(calls.length).toBeGreaterThan(10)
    const everything = [...calls, ...logs].join('\n')
    for (const secret of SECRETS) expect(everything).not.toContain(secret)
    // The webhook (and its token) is never printed, only used.
    expect(logs.join('\n')).not.toContain('discord.com')
    expect(logs.join('\n')).not.toContain('333')
    // Real alerts did go out, with the fixed text.
    expect(everything).toContain('Database backup failed')
  })
})
