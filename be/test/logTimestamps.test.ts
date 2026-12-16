/**
 * Timestamps go on the unattended jobs' console output and the request log,
 * and nowhere else: not on manual scripts, not inside library code, and never
 * in a Discord alert.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runCli, runGuardedCli } from '../scripts/backup/cli.js'

const ROOT = join(import.meta.dirname, '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const TIMESTAMP_IMPORT = /from '(\.\.\/)+(src\/)?logging\/timestamp\.js'/

const FIXED = () => new Date('2026-12-16T20:21:31.950Z')
const STAMP = '2026-12-16T20:21:31.950Z'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  process.exitCode = undefined
})

describe('which scripts are stamped (source check)', () => {
  const UNATTENDED = [
    'scripts/syncAll.ts',
    'scripts/alertsCheckStale.ts',
    'scripts/backupDb.ts',
    'scripts/backupTokens.ts',
  ]
  const MANUAL = [
    'scripts/syncPlaid.ts',
    'scripts/classify.ts',
    'scripts/importPlaidTokens.ts',
    'scripts/alertsTest.ts',
    'scripts/restoreCheck.ts',
    'scripts/restoreTokens.ts',
  ]

  it.each(UNATTENDED)('%s stamps and has no bare console output', (file) => {
    const source = read(file)
    expect(source).toMatch(TIMESTAMP_IMPORT)
    expect(source).not.toMatch(/console\.(log|error|warn|info)\(/)
  })

  it('backup:db runs through runGuardedCli, which stamps', () => {
    expect(read('scripts/backupDb.ts')).toMatch(/runGuardedCli\(/)
    expect(read('scripts/backupDb.ts')).not.toMatch(/\brunCli\(/)
  })

  it('backup:tokens (not guarded) asks runCli to stamp', () => {
    const source = read('scripts/backupTokens.ts')
    expect(source).toMatch(/\brunCli\(/)
    expect(source).toMatch(/stamp: true/)
  })

  it.each(MANUAL)('%s (run by hand) is not stamped', (file) => {
    const source = read(file)
    expect(source).not.toMatch(TIMESTAMP_IMPORT)
    expect(source).not.toMatch(/stamp: true/)
  })

  it('library code never stamps: only the request log imports the module', () => {
    const importers: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(ROOT, dir), {
        withFileTypes: true,
      })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (
          entry.name.endsWith('.ts') &&
          !entry.name.includes('.test.') &&
          /logging\/timestamp\.js'/.test(read(path))
        ) {
          importers.push(relative('.', path).replaceAll('\\', '/'))
        }
      }
    }
    walk('src')
    expect(importers).toEqual(['src/http/requestLog.ts'])
  })
})

describe('runCli', () => {
  const failing = async () => {
    throw new Error('SECRET_ERROR_TEXT')
  }

  it('stamps its error line when asked', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await runCli(failing, 'Backup failed (details hidden)', {
      stamp: true,
      now: FIXED,
    })
    expect(err).toHaveBeenCalledExactlyOnceWith(
      `${STAMP} Backup failed (details hidden)`,
    )
    expect(process.exitCode).toBe(1)
  })

  it('runGuardedCli stamps its guard line and its error line', async () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {})
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await runGuardedCli(failing, 'Backup failed (details hidden)', {
      now: FIXED,
      guard: {
        env: {},
        args: [],
        read: async () => ({ kind: 'unreadable' }),
      },
    })
    expect(out).toHaveBeenCalledExactlyOnceWith(
      `${STAMP} jobs: runner setting unavailable (runner_unreadable), running as local`,
    )
    expect(err).toHaveBeenCalledExactlyOnceWith(
      `${STAMP} Backup failed (details hidden)`,
    )
  })

  it('does not stamp for the manual (restore) scripts', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await runCli(failing, 'Token restore failed (details hidden)')
    expect(err).toHaveBeenCalledExactlyOnceWith(
      'Token restore failed (details hidden)',
    )
    await runCli(failing, 'Token restore failed (details hidden)', {
      now: FIXED,
    })
    expect(err).toHaveBeenLastCalledWith(
      'Token restore failed (details hidden)',
    )
  })

  it('stamps what is printed about the alert, but not the Discord payload', async () => {
    vi.stubEnv(
      'DISCORD_WEBHOOK_URL',
      'https://discord.com/api/webhooks/111/fake-token',
    )
    vi.stubEnv('DISCORD_WEBHOOK_URL_P1', '')
    const bodies: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        bodies.push(String(init?.body))
        return new Response(null, { status: 204 })
      }),
    )
    const out = vi.spyOn(console, 'log').mockImplementation(() => {})
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})

    await runCli(failing, 'Database backup failed (details hidden)', {
      alertId: 'backup_db_failed',
      stamp: true,
      now: FIXED,
    })

    expect(out).toHaveBeenCalledExactlyOnceWith(
      `${STAMP} [P2] backup_db_failed: Database backup failed - alert sent`,
    )
    expect(err).toHaveBeenCalledExactlyOnceWith(
      `${STAMP} Database backup failed (details hidden)`,
    )
    // The alert itself carries no time at all.
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).not.toContain(STAMP)
    expect(bodies[0]).not.toMatch(/\d{4}-\d{2}-\d{2}T/)
    expect(bodies[0]).not.toMatch(/"timestamp"/)
    // And nothing secret is printed.
    const everything = JSON.stringify([out.mock.calls, err.mock.calls])
    expect(everything).not.toContain('SECRET')
    expect(everything).not.toContain('discord.com')
  })
})
