import { describe, expect, it } from 'vitest'
import { ALERT_IDS, ALERTS } from './catalog.js'
import { runAlertsTest, sampleFields, USAGE } from './testCommand.js'

const MAIN = 'https://discord.com/api/webhooks/111/fake-main-token'
const P1 = 'https://discord.com/api/webhooks/222/fake-p1-token'

function run(argv: string[], env: Record<string, string> = {}) {
  const logs: string[] = []
  const fetched: { url: string; body: string }[] = []
  return {
    logs,
    fetched,
    done: runAlertsTest({
      argv,
      env,
      log: (l) => logs.push(l),
      send: {
        fetch: async (url, init) => {
          fetched.push({ url: String(url), body: String(init?.body) })
          return new Response(null, { status: 204 })
        },
      },
    }),
  }
}

describe('alerts:test', () => {
  it('builds the alert and sends NOTHING without --send, even with a webhook', async () => {
    const r = run(['--severity', 'P2'], { DISCORD_WEBHOOK_URL: MAIN })
    expect(await r.done).toBe(0)
    expect(r.fetched).toHaveLength(0)
    expect(r.logs[0]).toBe(
      'Test alert: [P2] backup_db_failed: Database backup failed',
    )
    expect(r.logs.join('\n')).toContain(
      '"title": "[P2] Database backup failed"',
    )
    expect(r.logs.at(-1)).toContain('Dry run: nothing was sent')
  })

  it('does not print the webhook URL, with or without --send', async () => {
    for (const argv of [
      ['--severity', 'P1'],
      ['--severity', 'P1', '--send'],
    ]) {
      const r = run(argv, {
        DISCORD_WEBHOOK_URL: MAIN,
        DISCORD_WEBHOOK_URL_P1: P1,
      })
      await r.done
      const text = r.logs.join('\n')
      expect(text).not.toContain('fake-main-token')
      expect(text).not.toContain('fake-p1-token')
      expect(text).not.toContain('discord.com')
    }
  })

  it('sends exactly one marked test message with --send, to the right webhook', async () => {
    const r = run(['--severity', 'P1', '--send'], {
      DISCORD_WEBHOOK_URL: MAIN,
      DISCORD_WEBHOOK_URL_P1: P1,
    })
    expect(await r.done).toBe(0)
    expect(r.fetched).toHaveLength(1)
    expect(r.fetched[0]?.url).toBe(P1)
    expect(r.fetched[0]?.body).toContain('This is a test message.')
    expect(r.fetched[0]?.body).toContain('backup_stale (test)')
  })

  it('--id picks an exact alert, and must match --severity', async () => {
    const r = run(['--id', 'sync_stale'])
    expect(await r.done).toBe(0)
    expect(r.logs[0]).toContain('[P2] sync_stale')
    const mismatch = run(['--id', 'sync_stale', '--severity', 'P1'])
    expect(await mismatch.done).toBe(2)
  })

  it('can test the P4 summary even though summaries are off', async () => {
    const r = run(['--severity', 'P4', '--send'], { DISCORD_WEBHOOK_URL: MAIN })
    expect(await r.done).toBe(0)
    expect(r.fetched).toHaveLength(1)
  })

  it('--send with no webhook configured sends nothing and exits 2', async () => {
    const r = run(['--severity', 'P3', '--send'])
    expect(await r.done).toBe(2)
    expect(r.fetched).toHaveLength(0)
  })

  it('an invalid webhook counts as none', async () => {
    const r = run(['--severity', 'P3', '--send'], {
      DISCORD_WEBHOOK_URL: 'https://evil.example/api/webhooks/1/SECRET_TOKEN',
    })
    expect(await r.done).toBe(2)
    expect(r.fetched).toHaveLength(0)
    expect(r.logs.join('\n')).not.toContain('SECRET_TOKEN')
  })

  it.each([
    [[]],
    [['--severity', 'P9']],
    [['--severity']],
    [['--id', 'nope']],
    [['--bogus']],
    [['--severity', 'P1', 'extra']],
  ])('rejects bad usage %j', async (argv) => {
    const r = run(argv, { DISCORD_WEBHOOK_URL: MAIN })
    expect(await r.done).toBe(2)
    expect(r.fetched).toHaveLength(0)
    expect(r.logs.join('\n')).toContain(USAGE.split('\n')[0]!.slice(0, 20))
  })

  it('a failed send exits 1', async () => {
    const logs: string[] = []
    const code = await runAlertsTest({
      argv: ['--severity', 'P2', '--send'],
      env: { DISCORD_WEBHOOK_URL: MAIN },
      log: (l) => logs.push(l),
      send: { fetch: async () => new Response('no', { status: 500 }) },
    })
    expect(code).toBe(1)
  })
})

describe('sampleFields', () => {
  it('gives a sample for every field of every alert, within the closed set', () => {
    for (const id of ALERT_IDS) {
      const sample = sampleFields(id)
      expect(Object.keys(sample).sort()).toEqual([...ALERTS[id].fields].sort())
    }
  })
})
