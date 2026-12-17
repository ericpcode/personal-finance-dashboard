import { describe, expect, it } from 'vitest'
import {
  type Env,
  isOffsiteEnabled,
  loadEnv,
  requireOffsiteConfig,
} from './env.js'

const CONFIG =
  process.platform === 'win32' ? 'C:\\fake\\r.conf' : '/fake/r.conf'
const env = (extra: Record<string, string>): Env => loadEnv(extra)

describe('isOffsiteEnabled', () => {
  it('is on only when OFFSITE_REMOTE has a value', () => {
    expect(isOffsiteEnabled(env({}))).toBe(false)
    expect(isOffsiteEnabled(env({ OFFSITE_REMOTE: '' }))).toBe(false)
    expect(isOffsiteEnabled(env({ OFFSITE_REMOTE: '  ' }))).toBe(false)
    expect(isOffsiteEnabled(env({ OFFSITE_REMOTE: 'store' }))).toBe(true)
  })
})

describe('requireOffsiteConfig', () => {
  const ok = { OFFSITE_REMOTE: 'store', OFFSITE_RCLONE_CONFIG: CONFIG }

  it('returns the settings with defaults', () => {
    expect(requireOffsiteConfig(env(ok))).toEqual({
      remote: 'store',
      path: 'pfd-backups',
      configFile: CONFIG,
      bin: 'rclone',
    })
  })

  it('takes a folder and a program from the environment', () => {
    const cfg = requireOffsiteConfig(
      env({ ...ok, OFFSITE_PATH: 'a/b-1', OFFSITE_RCLONE_BIN: '/opt/rclone' }),
    )
    expect(cfg.path).toBe('a/b-1')
    expect(cfg.bin).toBe('/opt/rclone')
  })

  it('names the missing variable', () => {
    expect(() => requireOffsiteConfig(env({}))).toThrow(
      'OFFSITE_REMOTE is not set',
    )
    expect(() =>
      requireOffsiteConfig(env({ OFFSITE_REMOTE: 'store' })),
    ).toThrow('OFFSITE_RCLONE_CONFIG is not set')
  })

  it.each(['gdrive:', 'a b', 'a/b', '../x', 'x'.repeat(41), 'é'])(
    'rejects the remote name %j without echoing it',
    (bad) => {
      let message = ''
      try {
        requireOffsiteConfig(env({ ...ok, OFFSITE_REMOTE: bad }))
      } catch (error) {
        message = (error as Error).message
      }
      expect(message).toMatch(/^OFFSITE_REMOTE must /)
      expect(message).not.toContain(bad)
    },
  )

  it.each([
    '/abs',
    'a//b',
    'a/../b',
    '..',
    '.',
    'a b',
    'a:b',
    'a\\b',
    '~/x',
    'a/',
  ])('rejects the folder %j', (bad) => {
    expect(() =>
      requireOffsiteConfig(env({ ...ok, OFFSITE_PATH: bad })),
    ).toThrow(/^OFFSITE_PATH must /)
  })

  it('rejects a relative config path, without echoing it', () => {
    let message = ''
    try {
      requireOffsiteConfig(
        env({ ...ok, OFFSITE_RCLONE_CONFIG: 'rel/secret.conf' }),
      )
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toBe('OFFSITE_RCLONE_CONFIG must be an absolute path')
  })

  it('rejects a program name with spaces or quotes', () => {
    expect(() =>
      requireOffsiteConfig(env({ ...ok, OFFSITE_RCLONE_BIN: 'rclone --x' })),
    ).toThrow(/^OFFSITE_RCLONE_BIN must /)
  })

  it('treats empty variables as unset', () => {
    expect(
      requireOffsiteConfig(
        env({ ...ok, OFFSITE_PATH: '', OFFSITE_RCLONE_BIN: '' }),
      ),
    ).toMatchObject({ path: 'pfd-backups', bin: 'rclone' })
  })
})
