/**
 * A backup failure must alert, even when the script crashes before doing any
 * work, and the alert must carry nothing from the error.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAlerter } from '../src/alerts/alerter.js'
import { readAlertConfig } from '../src/alerts/config.js'
import { runCli } from '../scripts/backup/cli.js'

const WEBHOOK = 'https://discord.com/api/webhooks/111/fake-token-SECRET_TOKEN'

function harness() {
  const bodies: string[] = []
  const logs: string[] = []
  const alerter = createAlerter({
    config: readAlertConfig({ DISCORD_WEBHOOK_URL: WEBHOOK }),
    log: (l) => logs.push(l),
    send: {
      fetch: async (_url, init) => {
        bodies.push(String(init?.body))
        return new Response(null, { status: 204 })
      },
    },
  })
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  return { alerter, bodies, logs, errors }
}

afterEach(() => {
  vi.restoreAllMocks()
  process.exitCode = undefined
})

describe('runCli alerts', () => {
  it('a database backup that throws raises backup_db_failed (P2) and exits 1', async () => {
    const h = harness()
    await runCli(
      async () => {
        throw new Error(
          'pg_dump: SECRET_ERROR_TEXT postgres://u:SECRET_TOKEN@h/db',
        )
      },
      'Database backup failed (details hidden)',
      { alertId: 'backup_db_failed', alerter: h.alerter },
    )
    expect(process.exitCode).toBe(1)
    expect(h.bodies).toHaveLength(1)
    expect(h.bodies[0]).toContain('[P2] Database backup failed')
    expect(h.logs).toEqual([
      '[P2] backup_db_failed: Database backup failed - alert sent',
    ])
    // Only the fixed message is printed, and nothing leaks anywhere.
    expect(h.errors).toHaveBeenCalledWith(
      'Database backup failed (details hidden)',
    )
    const everything = [
      ...h.bodies,
      ...h.logs,
      JSON.stringify(h.errors.mock.calls),
    ].join('\n')
    expect(everything).not.toContain('SECRET')
    expect(everything).not.toContain('postgres://')
  })

  it('a crash before any work (a bad setting) still alerts', async () => {
    const h = harness()
    await runCli(
      async () => {
        throw new Error('BACKUP_ENCRYPTION_KEY is not set')
      },
      'Token backup failed (details hidden)',
      { alertId: 'backup_tokens_failed', alerter: h.alerter },
    )
    expect(h.bodies[0]).toContain('[P2] Token backup failed')
    // A setting error names the variable (known safe), and the alert is sent too.
    expect(h.errors).toHaveBeenCalledWith('BACKUP_ENCRYPTION_KEY is not set')
  })

  it('a non-zero exit code also alerts', async () => {
    const h = harness()
    await runCli(async () => 3, 'x', {
      alertId: 'backup_db_failed',
      alerter: h.alerter,
    })
    expect(process.exitCode).toBe(3)
    expect(h.bodies).toHaveLength(1)
  })

  it('success sends nothing', async () => {
    const h = harness()
    await runCli(async () => 0, 'x', {
      alertId: 'backup_db_failed',
      alerter: h.alerter,
    })
    expect(process.exitCode).toBe(0)
    expect(h.bodies).toHaveLength(0)
    expect(h.logs).toHaveLength(0)
  })

  it('a script with no alert id (restore) alerts nothing', async () => {
    const h = harness()
    await runCli(
      async () => {
        throw new Error('boom')
      },
      'Restore check failed (details hidden)',
      { alerter: h.alerter },
    )
    expect(process.exitCode).toBe(1)
    expect(h.bodies).toHaveLength(0)
  })

  it('a failing alert never changes the outcome or throws', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const alerter = createAlerter({
      config: readAlertConfig({ DISCORD_WEBHOOK_URL: WEBHOOK }),
      log: () => {},
      send: {
        fetch: async () => {
          throw new Error(`down ${WEBHOOK}`)
        },
      },
    })
    await expect(
      runCli(
        async () => {
          throw new Error('x')
        },
        'Database backup failed (details hidden)',
        { alertId: 'backup_db_failed', alerter },
      ),
    ).resolves.toBeUndefined()
    expect(process.exitCode).toBe(1)
    expect(JSON.stringify(errors.mock.calls)).not.toContain('SECRET_TOKEN')
  })

  it('with no webhook set it is a clean no-op that still reports the failure', async () => {
    const logs: string[] = []
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const alerter = createAlerter({
      config: readAlertConfig({}),
      log: (l) => logs.push(l),
    })
    await runCli(
      async () => {
        throw new Error('x')
      },
      'Database backup failed (details hidden)',
      { alertId: 'backup_db_failed', alerter },
    )
    expect(process.exitCode).toBe(1)
    expect(logs).toEqual([
      '[P2] backup_db_failed: Database backup failed - alert not configured',
    ])
  })
})
