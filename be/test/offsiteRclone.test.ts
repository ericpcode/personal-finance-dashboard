/**
 * The rclone wrapper with a fake rclone (no process, no network, no login):
 * the closed subcommand list, what is passed to rclone, and that its output
 * never reaches a message.
 */
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  ALLOWED_SUBCOMMANDS,
  createRclone,
  describeRcloneExit,
  rcloneEnv,
} from '../scripts/backup/rclone.js'
import { createFakeRclone } from './helpers/fakeRclone.js'

let root: string
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'pfd-rclone-test-'))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const CONFIG = path.join(tmpdir(), 'fake-config', 'r.conf')

function setup() {
  const fake = createFakeRclone({ root })
  const rclone = createRclone({
    spawner: fake.spawner,
    bin: 'rclone',
    configFile: CONFIG,
    baseEnv: {
      PATH: '/bin',
      HOME: '/home/x',
      DATABASE_URL: 'postgres://u:p@h/d',
      BACKUP_ENCRYPTION_KEY: 'KEY',
      TOKEN_ENCRYPTION_KEY: 'KEY2',
      DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/x',
      RCLONE_CONFIG_STORE_TOKEN: '{"refresh_token":"SECRET"}',
      RCLONE_CONFIG_PASS: 'SECRETPASS',
    },
  })
  return { fake, rclone }
}

describe('what rclone is asked to do', () => {
  it('only ever runs lsjson, copyto, and version', async () => {
    expect([...ALLOWED_SUBCOMMANDS]).toEqual(['lsjson', 'copyto', 'version'])
    const { fake, rclone } = setup()
    const file = path.join(root, 'local.bin')
    writeFileSync(file, 'x')
    await rclone.version()
    await rclone.list('store:a/db')
    await rclone.upload(file, 'store:a/db/db-20261215T030000Z.dump.enc')
    await rclone.download(
      'store:a/db/db-20261215T030000Z.dump.enc',
      path.join(root, 'dl.bin'),
    )
    expect(new Set(fake.subcommands())).toEqual(
      new Set(['version', 'lsjson', 'copyto']),
    )
  })

  it('has no way to name a deleting, moving, or syncing command', () => {
    const source = readFileSync(
      path.join(import.meta.dirname, '../scripts/backup/rclone.ts'),
      'utf8',
    )
    // The words may appear in comments, but never as a string in code.
    const code = source
      .split('\n')
      .filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l))
      .join('\n')
    for (const word of [
      'delete',
      'deletefile',
      'purge',
      'sync',
      'bisync',
      'move',
      'moveto',
      'cleanup',
      'rmdir',
      'rmdirs',
      'mount',
      'config',
      'obscure',
    ]) {
      expect(code, word).not.toMatch(new RegExp(`['"\`]${word}['"\`]`))
    }
  })

  it('puts the config path first and nothing else that is private on the command line', async () => {
    const { fake, rclone } = setup()
    await rclone.list('store:a/db')
    const call = fake.calls[0]!
    expect(call.command).toBe('rclone')
    expect(call.args.slice(0, 4)).toEqual([
      '--config',
      CONFIG,
      '--quiet',
      'lsjson',
    ])
    expect(call.args).toEqual([
      '--config',
      CONFIG,
      '--quiet',
      'lsjson',
      '--files-only',
      '--hash',
      'store:a/db',
    ])
  })

  it('an upload can never replace an existing remote file', async () => {
    const { fake, rclone } = setup()
    const file = path.join(root, 'u.bin')
    writeFileSync(file, 'x')
    await rclone.upload(file, 'store:a/db/db-20261215T030000Z.dump.enc')
    const args = fake.calls[0]!.args
    expect(args).toContain('--ignore-existing')
    expect(args).toContain('--immutable')
    expect(args.slice(-2)).toEqual([
      file,
      'store:a/db/db-20261215T030000Z.dump.enc',
    ])
  })

  it('a second upload of the same name leaves the first copy as it was', async () => {
    const { fake, rclone } = setup()
    const a = path.join(root, 'a.bin')
    const b = path.join(root, 'b.bin')
    writeFileSync(a, 'first')
    writeFileSync(b, 'second')
    await rclone.upload(a, 'store:keep/db/x.enc')
    await rclone.upload(b, 'store:keep/db/x.enc')
    expect(readFileSync(path.join(root, 'store/keep/db/x.enc'), 'utf8')).toBe(
      'first',
    )
    expect(fake.remoteNames('store:keep/db')).toEqual(['x.enc'])
  })
})

describe('the environment rclone gets', () => {
  it('is a short allowlist: no app secret and no RCLONE_ variable', async () => {
    const { fake, rclone } = setup()
    await rclone.version()
    const env = fake.calls[0]!.env
    expect(env).toEqual({ PATH: '/bin', HOME: '/home/x' })
    expect(JSON.stringify(env)).not.toMatch(/SECRET|KEY|postgres|discord/i)
  })

  it('passes proxy and certificate settings through', () => {
    expect(
      rcloneEnv({ HTTPS_PROXY: 'p', SSL_CERT_FILE: 'c', OTHER: 'x' }),
    ).toEqual({ HTTPS_PROXY: 'p', SSL_CERT_FILE: 'c' })
  })
})

describe('failures are reported by fixed words only', () => {
  const SECRET = 'SECRET-from-rclone-stderr token=abc remote=mybank'

  it.each([
    [127, /not found .*OFFSITE_RCLONE_BIN/],
    [3, /remote folder was not found/],
    [4, /file was not found/],
    [5, /temporary error/],
    [7, /fatal error/],
    [1, /exit code 1; details hidden/],
    [9, /exit code 9; details hidden/],
  ])('exit %i', async (code, pattern) => {
    const { fake, rclone } = setup()
    fake.failNext('copyto', code, SECRET)
    const file = path.join(root, 'f.bin')
    writeFileSync(file, 'x')
    const error = await rclone.upload(file, 'store:a/db/x').then(
      () => null,
      (e: Error) => e,
    )
    expect(error?.message).toMatch(pattern)
    expect(error?.message).not.toContain('SECRET')
    expect(error?.message).not.toContain('mybank')
  })

  it('recognises an expired login from stderr, and still hides it', () => {
    for (const stderr of [
      'oauth2: cannot fetch token: 400 Bad Request {"error":"invalid_grant"}',
      'Token has been expired or revoked.',
      "couldn't fetch token: invalid_grant",
    ]) {
      const message = describeRcloneExit(1, stderr)
      expect(message).toMatch(/login has expired or was revoked/)
      expect(message).not.toContain('invalid_grant')
      expect(message).not.toContain('Bad Request')
    }
  })

  it('a folder that does not exist yet lists as empty', async () => {
    const { rclone } = setup()
    expect(await rclone.list('store:never/db')).toEqual([])
  })

  it('any other list failure is an error', async () => {
    const { fake, rclone } = setup()
    fake.failNext('lsjson', 5, SECRET)
    await expect(rclone.list('store:a/db')).rejects.toThrow(/temporary error/)
  })

  it('an unreadable listing is a fixed message that does not quote it', async () => {
    const { fake } = setup()
    fake.seed('store:odd/db', 'x.enc', Buffer.from('abc'))
    const junk = createRclone({
      spawner: (command, args, options) => ({
        ...fake.spawner(command, args, options),
        stdout: Readable.from([Buffer.from('<<SECRET html>>')]),
      }),
      bin: 'rclone',
      configFile: CONFIG,
      baseEnv: {},
    })
    const error = await junk.list('store:odd/db').then(
      () => null,
      (e: Error) => e,
    )
    expect(error?.message).toBe(
      'rclone returned a listing that could not be read',
    )
  })

  it('lists name, size, and a lower-cased MD5 when there is one', async () => {
    const { fake, rclone } = setup()
    fake.seed('store:list/db', 'a.enc', Buffer.from('hello'))
    const [item] = await rclone.list('store:list/db')
    expect(item).toMatchObject({ name: 'a.enc', size: 5 })
    expect(item?.md5).toBe('5d41402abc4b2a76b9719d911017c592')
    fake.noHashes(true)
    expect((await rclone.list('store:list/db'))[0]).toEqual({
      name: 'a.enc',
      size: 5,
    })
    expect(readdirSync(path.join(root, 'store/list/db'))).toEqual(['a.enc'])
  })
})

describe('the offsite code cannot delete', () => {
  // A belt-and-braces check on the source itself: none of rclone's commands
  // that remove, move, or overwrite remote data, and none of the flags that
  // make copy delete, may appear in the offsite code.
  const FILES = [
    'scripts/backup/rclone.ts',
    'scripts/backup/offsite.ts',
    'scripts/backup/offsiteJob.ts',
    'scripts/backupOffsite.ts',
    'src/jobs/offsiteState.ts',
  ]
  const FORBIDDEN =
    /['"`](delete|deletefile|purge|sync|move|moveto|cleanup|rmdirs|rmdir|dedupe|bisync|mount|serve|obscure|config|authorize|reconnect)['"`]|--delete|--(?:no-)?check-first|--backup-dir|--suffix|--track-renames/

  it.each(FILES)('%s has no delete-capable command or flag', async (file) => {
    const { readFile } = await import('node:fs/promises')
    const { join } = await import('node:path')
    const text = await readFile(join(import.meta.dirname, '..', file), 'utf8')
    // Comments may explain what is forbidden; only code is checked.
    const code = text
      .split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .join('\n')
    expect(code).not.toMatch(FORBIDDEN)
  })

  it('the wrapper allows exactly lsjson, copyto and version', async () => {
    const { ALLOWED_SUBCOMMANDS } = await import('../scripts/backup/rclone.js')
    expect([...ALLOWED_SUBCOMMANDS].sort()).toEqual([
      'copyto',
      'lsjson',
      'version',
    ])
  })

  it('uploads always carry both no-overwrite flags', async () => {
    const { readFile } = await import('node:fs/promises')
    const { join } = await import('node:path')
    const text = await readFile(
      join(import.meta.dirname, '..', 'scripts/backup/rclone.ts'),
      'utf8',
    )
    expect(text).toContain('--ignore-existing')
    expect(text).toContain('--immutable')
  })
})
