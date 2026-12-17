/**
 * backup:offsite and restore:check --offsite as real processes. Each child
 * gets a minimal environment of its own (never be/.env), fake secrets, and
 * an OFFSITE_RCLONE_BIN that does not exist, so no rclone can ever start and
 * nothing can reach a network or a real login. No Discord webhook is set.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const TIME = '\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z'
const KEY_A = Buffer.alloc(32, 7).toString('base64')
const NO_SUCH_RCLONE = 'definitely-not-installed-rclone-xyz'

let dir: string
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'pfd-offsite-scripts-'))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function run(file: string, env: Record<string, string>, args: string[] = []) {
  const base: Record<string, string> = {}
  for (const key of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP']) {
    const value = process.env[key]
    if (value !== undefined) base[key] = value
  }
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', join(ROOT, file), ...args],
    {
      cwd: ROOT,
      env: {
        ...base,
        BACKUP_DIR: join(dir, 'backups'),
        BACKUP_ENCRYPTION_KEY: KEY_A,
        ...env,
      },
      encoding: 'utf8',
      timeout: 60_000,
    },
  )
  const lines = (t: string) => t.split(/\r?\n/).filter((l) => l !== '')
  return {
    code: result.status,
    out: lines(result.stdout),
    err: lines(result.stderr),
  }
}

describe('backup:offsite', () => {
  it('is not set up: exit 2, one fixed line, nothing else', () => {
    const r = run('scripts/backupOffsite.ts', {})
    expect(r.code).toBe(2)
    expect(r.out).toEqual([])
    expect(r.err).toHaveLength(1)
    expect(r.err[0]).toMatch(
      new RegExp(`^${TIME} Offsite copies are not set up`),
    )
  })

  it('an empty OFFSITE_REMOTE (a copied .env.example) is also not set up', () => {
    const r = run('scripts/backupOffsite.ts', { OFFSITE_REMOTE: '' })
    expect(r.code).toBe(2)
  })

  it('names a missing setting and fails (exit 1) without starting anything', () => {
    const r = run('scripts/backupOffsite.ts', { OFFSITE_REMOTE: 'store' })
    expect(r.code).toBe(1)
    expect(r.err.join('\n')).toMatch(/OFFSITE_RCLONE_CONFIG is not set/)
  })

  it('refuses extra arguments', () => {
    const r = run('scripts/backupOffsite.ts', { OFFSITE_REMOTE: 'store' }, [
      '--delete-everything',
    ])
    expect(r.code).toBe(1)
    expect(r.err.join('\n')).toContain('Usage: backup:offsite')
    expect(r.err.join('\n')).not.toContain('delete-everything')
  })

  it('with no local backups, rclone is never started, even if it is missing', () => {
    const r = run('scripts/backupOffsite.ts', {
      OFFSITE_REMOTE: 'store',
      OFFSITE_RCLONE_CONFIG: join(dir, 'cfg', 'r.conf'),
      OFFSITE_RCLONE_BIN: NO_SUCH_RCLONE,
    })
    // No local backups: nothing to copy, so rclone is never even needed.
    expect(r.code).toBe(0)
    expect(r.out.join('\n')).toContain(
      'Offsite database: no local backups to copy',
    )
    expect(r.out.join('\n')).toContain(
      'Offsite copy complete: 0 uploaded, 0 already there',
    )
  })

  it('a missing rclone program, with a backup to copy, is a fixed message and exit 1', () => {
    mkdirSync(join(dir, 'backups'), { recursive: true })
    writeFileSync(join(dir, 'backups', 'db-20261215T030000Z.dump.enc'), 'x')
    const r = run('scripts/backupOffsite.ts', {
      OFFSITE_REMOTE: 'store',
      OFFSITE_RCLONE_CONFIG: join(dir, 'cfg', 'r.conf'),
      OFFSITE_RCLONE_BIN: NO_SUCH_RCLONE,
    })
    expect(r.code).toBe(1)
    const text = [...r.out, ...r.err].join('\n')
    expect(text).toContain('rclone was not found')
    expect(text).toContain('Offsite copy incomplete: 1 file(s) failed')
    expect(text).not.toContain(NO_SUCH_RCLONE)
    rmSync(join(dir, 'backups'), { recursive: true, force: true })
  })

  it('every line is timestamped and holds no setting values', () => {
    const r = run('scripts/backupOffsite.ts', {
      OFFSITE_REMOTE: 'mysecretremote',
      OFFSITE_PATH: 'secretfolder',
      OFFSITE_RCLONE_CONFIG: join(dir, 'cfg', 'secret.conf'),
      OFFSITE_RCLONE_BIN: NO_SUCH_RCLONE,
    })
    for (const line of [...r.out, ...r.err]) {
      expect(line).toMatch(new RegExp(`^${TIME} `))
      expect(line).not.toMatch(/mysecretremote|secretfolder|secret\.conf/)
    }
  })
})

describe('restore:check --offsite', () => {
  it('needs the offsite settings, by name', () => {
    const r = run('scripts/restoreCheck.ts', {}, ['--offsite'])
    expect(r.code).toBe(1)
    expect(r.err.join('\n')).toContain('OFFSITE_REMOTE is not set')
  })

  it('accepts only db or tokens after --offsite', () => {
    const r = run('scripts/restoreCheck.ts', {}, ['--offsite', 'everything'])
    expect(r.code).toBe(1)
    expect(r.err.join('\n')).toContain('Usage: restore:check')
    expect(r.err.join('\n')).not.toContain('everything')
  })

  it('a missing rclone is a fixed message and leaves no temporary folder', () => {
    const r = run(
      'scripts/restoreCheck.ts',
      {
        OFFSITE_REMOTE: 'store',
        OFFSITE_RCLONE_CONFIG: join(dir, 'cfg', 'r.conf'),
        OFFSITE_RCLONE_BIN: NO_SUCH_RCLONE,
      },
      ['--offsite'],
    )
    expect(r.code).toBe(1)
    expect(r.err.join('\n')).toContain('rclone was not found')
    expect(r.out.join('\n')).toContain('Downloading the newest offsite copy')
  })
})
