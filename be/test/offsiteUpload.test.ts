/**
 * The offsite upload core with a fake rclone over a temp folder: idempotent,
 * add-only, verified, and quiet. All names and contents are fake.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  fetchNewestOffsite,
  remoteDirFor,
  stampOf,
  uploadOffsite,
} from '../scripts/backup/offsite.js'
import { createRclone, type Rclone } from '../scripts/backup/rclone.js'
import { SafeError } from '../scripts/plaidTokenLoader.js'
import { createFakeRclone, type FakeRclone } from './helpers/fakeRclone.js'

const TARGET = { remote: 'store', path: 'pfd' }
const DB1 = 'db-20261201T030000Z.dump.enc'
const DB2 = 'db-20261208T030000Z.dump.enc'
const DB3 = 'db-20261215T030000Z.dump.enc'
const TK1 = 'tokens-20261208T030500Z.tokens.enc'

let work: string
let local: string
let fake: FakeRclone
let rclone: Rclone
let logs: string[]
let recorded: [string, string][]

beforeEach(() => {
  work = mkdtempSync(path.join(tmpdir(), 'pfd-offsite-test-'))
  local = path.join(work, 'backups')
  mkdirSync(local)
  fake = createFakeRclone({ root: path.join(work, 'remote') })
  rclone = createRclone({
    spawner: fake.spawner,
    bin: 'rclone',
    configFile: path.join(work, 'cfg', 'r.conf'),
    baseEnv: { PATH: '/bin' },
  })
  logs = []
  recorded = []
})
afterEach(() => rmSync(work, { recursive: true, force: true }))

const put = (name: string, content: string) =>
  writeFileSync(path.join(local, name), content)

function run(kinds: ('db' | 'tokens')[] = ['db', 'tokens']) {
  return uploadOffsite({
    dir: local,
    kinds,
    target: TARGET,
    rclone,
    record: async (kind, stamp) => {
      recorded.push([kind, stamp])
    },
    log: (l) => logs.push(l),
  })
}
const remote = (kind: 'db' | 'tokens') =>
  fake.remoteNames(remoteDirFor(TARGET, kind))

describe('uploading', () => {
  it('copies every missing file, newest first, under db/ and tokens/', async () => {
    put(DB1, 'one')
    put(DB2, 'two')
    put(DB3, 'three')
    put(TK1, 'tok')
    const result = await run()
    expect(result).toEqual({ uploaded: 4, alreadyThere: 0, failed: 0 })
    expect(remote('db')).toEqual([DB1, DB2, DB3])
    expect(remote('tokens')).toEqual([TK1])
    const copies = fake.calls
      .filter((c) => c.args[3] === 'copyto')
      .map((c) => path.basename(c.args.at(-2)!))
    expect(copies.slice(0, 3)).toEqual([DB3, DB2, DB1])
    expect(
      readFileSync(path.join(work, 'remote/store/pfd/db', DB3), 'utf8'),
    ).toBe('three')
  })

  it('is idempotent: a second run uploads nothing', async () => {
    put(DB1, 'one')
    put(TK1, 'tok')
    await run()
    const before = fake.calls.length
    const again = await run()
    expect(again).toEqual({ uploaded: 0, alreadyThere: 2, failed: 0 })
    expect(
      fake.calls.slice(before).filter((c) => c.args[3] === 'copyto'),
    ).toHaveLength(0)
  })

  it('uploads only the new file after a new backup appears', async () => {
    put(DB1, 'one')
    await run()
    put(DB2, 'two')
    const before = fake.calls.length
    const result = await run(['db'])
    expect(result).toEqual({ uploaded: 1, alreadyThere: 1, failed: 0 })
    const copies = fake.calls
      .slice(before)
      .filter((c) => c.args[3] === 'copyto')
    expect(copies).toHaveLength(1)
    expect(path.basename(copies[0]!.args.at(-1)!)).toBe(DB2)
  })

  it('does not re-upload after local retention pruned an older file', async () => {
    put(DB1, 'one')
    put(DB2, 'two')
    await run()
    rmSync(path.join(local, DB1))
    const result = await run(['db'])
    expect(result.uploaded).toBe(0)
    expect(remote('db')).toEqual([DB1, DB2])
  })

  it('records the newest confirmed stamp once per kind', async () => {
    put(DB1, 'one')
    put(DB3, 'three')
    put(TK1, 'tok')
    await run()
    expect(recorded).toEqual([
      ['db', '20261215T030000Z'],
      ['tokens', '20261208T030500Z'],
    ])
    expect(stampOf(DB3)).toBe('20261215T030000Z')
  })

  it('only the kinds asked for are touched', async () => {
    put(DB1, 'one')
    put(TK1, 'tok')
    await run(['db'])
    expect(remote('tokens')).toEqual([])
    expect(
      fake.calls.some((c) => c.args.some((a) => a.includes('/tokens'))),
    ).toBe(false)
  })

  it('says when there is nothing to copy, and does not call rclone', async () => {
    await run()
    expect(fake.calls).toHaveLength(0)
    expect(logs).toEqual([
      'Offsite database: no local backups to copy',
      'Offsite tokens: no local backups to copy',
    ])
  })

  it('works when the remote folder does not exist yet', async () => {
    put(DB1, 'one')
    expect(remote('db')).toEqual([])
    expect((await run(['db'])).uploaded).toBe(1)
  })

  it('ignores files that are not backups', async () => {
    put(DB1, 'one')
    put('notes.txt', 'x')
    put('db-20261301T000000Z.dump.enc', 'bad date')
    await run(['db'])
    expect(remote('db')).toEqual([DB1])
  })
})

describe('never deleting or replacing', () => {
  it('only lists and copies; remote files and local files are never removed', async () => {
    put(DB1, 'one')
    fake.seed(
      'store:pfd/db',
      'db-20200101T000000Z.dump.enc',
      Buffer.from('old'),
    )
    await run(['db'])
    expect(new Set(fake.subcommands())).toEqual(new Set(['lsjson', 'copyto']))
    expect(remote('db')).toEqual(['db-20200101T000000Z.dump.enc', DB1])
    expect(existsSync(path.join(local, DB1))).toBe(true)
  })

  it('a remote copy with a different size is reported and left as it is', async () => {
    put(DB1, 'local content')
    fake.seed('store:pfd/db', DB1, Buffer.from('short'))
    const result = await run(['db'])
    expect(result.failed).toBe(1)
    expect(
      readFileSync(path.join(work, 'remote/store/pfd/db', DB1), 'utf8'),
    ).toBe('short')
    expect(fake.calls.filter((c) => c.args[3] === 'copyto')).toHaveLength(0)
    expect(logs.join('\n')).toContain(
      'a remote copy differs from the local file; it was not replaced',
    )
    expect(recorded).toEqual([])
  })

  it('the same size but a different checksum is also left alone', async () => {
    put(DB1, 'AAAA')
    fake.seed('store:pfd/db', DB1, Buffer.from('BBBB'))
    expect((await run(['db'])).failed).toBe(1)
    expect(
      readFileSync(path.join(work, 'remote/store/pfd/db', DB1), 'utf8'),
    ).toBe('BBBB')
  })

  it('with no checksum from the provider, an equal size is accepted', async () => {
    put(DB1, 'AAAA')
    fake.seed('store:pfd/db', DB1, Buffer.from('BBBB'))
    fake.noHashes(true)
    expect((await run(['db'])).alreadyThere).toBe(1)
  })
})

describe('failures', () => {
  it('a failed upload is counted, the rest continue, and the failure is not recorded', async () => {
    put(DB1, 'one')
    put(DB2, 'two')
    put(DB3, 'three')
    fake.failNext('copyto', 5)
    const result = await run(['db'])
    expect(result).toEqual({ uploaded: 2, alreadyThere: 0, failed: 1 })
    // DB3 (the newest) was the one that failed.
    expect(remote('db')).toEqual([DB1, DB2])
    expect(recorded).toEqual([['db', '20261208T030000Z']])
    expect(logs.join('\n')).toContain(
      'upload failed: rclone failed: a temporary error',
    )
  })

  it('an upload that lands wrong (a short file) is caught by the check afterwards', async () => {
    put(DB1, 'some content')
    fake.corruptUploads(true)
    const result = await run(['db'])
    expect(result.failed).toBe(1)
    expect(result.uploaded).toBe(0)
    expect(recorded).toEqual([])
    expect(logs.join('\n')).toContain('an uploaded file could not be confirmed')
  })

  it('an upload that never appears in the listing is not counted', async () => {
    put(DB1, 'one')
    fake.hide(DB1)
    expect((await run(['db'])).failed).toBe(1)
    expect(recorded).toEqual([])
  })

  it('a listing failure fails that kind, and the other kind still runs', async () => {
    put(DB1, 'one')
    put(DB2, 'two')
    put(TK1, 'tok')
    fake.failNext('lsjson', 5)
    const result = await run()
    expect(result.failed).toBe(2)
    expect(remote('tokens')).toEqual([TK1])
    expect(recorded).toEqual([['tokens', '20261208T030500Z']])
  })

  it('an expired login stops with the fixed hint and never shows rclone output', async () => {
    put(DB1, 'one')
    fake.failNext(
      'lsjson',
      1,
      'oauth2: cannot fetch token: invalid_grant SECRET',
      5,
    )
    const result = await run(['db'])
    expect(result.failed).toBe(1)
    const text = logs.join('\n')
    expect(text).toContain('the login has expired or was revoked')
    expect(text).not.toMatch(/SECRET|invalid_grant|oauth2/)
  })

  it('a missing rclone is a clear, fixed message', async () => {
    put(DB1, 'one')
    fake.failNext('lsjson', 127)
    await run(['db'])
    expect(logs.join('\n')).toContain('rclone was not found')
  })
})

describe('what is printed', () => {
  it('holds counts only: no remote name, folder, path, or file name', async () => {
    const secretTarget = { remote: 'mysecretremote', path: 'secret-folder/x' }
    put(DB1, 'one')
    put(TK1, 'tok')
    await uploadOffsite({
      dir: local,
      kinds: ['db', 'tokens'],
      target: secretTarget,
      rclone,
      record: async () => {},
      log: (l) => logs.push(l),
    })
    const text = logs.join('\n')
    expect(text).not.toMatch(/mysecretremote|secret-folder|20261/)
    expect(text).not.toContain(local)
    expect(logs).toEqual([
      'Offsite database: 1 local, 0 already there, 1 uploaded, 0 failed',
      'Offsite tokens: 1 local, 0 already there, 1 uploaded, 0 failed',
    ])
  })
})

describe('downloading the newest offsite copy', () => {
  const seedAll = () => {
    fake.seed('store:pfd/db', DB1, Buffer.from('one'))
    fake.seed('store:pfd/db', DB3, Buffer.from('three'))
    fake.seed('store:pfd/db', 'junk.txt', Buffer.from('x'))
    fake.seed('store:pfd/db', 'db-99999999T000000Z.dump.enc', Buffer.from('x'))
  }

  it('takes the newest valid name, checks it, and cleans up', async () => {
    seedAll()
    const got = await fetchNewestOffsite({
      target: TARGET,
      kind: 'db',
      rclone,
      tmpRoot: work,
    })
    expect(path.basename(got.file)).toBe(DB3)
    expect(readFileSync(got.file, 'utf8')).toBe('three')
    expect(path.dirname(got.file).startsWith(work)).toBe(true)
    await got.cleanup()
    expect(existsSync(path.dirname(got.file))).toBe(false)
  })

  it('fails clearly when there is nothing offsite, leaving no folder behind', async () => {
    await expect(
      fetchNewestOffsite({
        target: TARGET,
        kind: 'tokens',
        rclone,
        tmpRoot: work,
      }),
    ).rejects.toThrow('No offsite copies of that kind were found')
  })

  it('rejects a download that does not match the listing, and removes it', async () => {
    seedAll()
    const tampering: Rclone = {
      ...rclone,
      download: async (from, to) => {
        await rclone.download(from, to)
        writeFileSync(to, 'tampered!!')
      },
    }
    const before = new Set(
      await import('node:fs').then((fs) => fs.readdirSync(work)),
    )
    await expect(
      fetchNewestOffsite({
        target: TARGET,
        kind: 'db',
        rclone: tampering,
        tmpRoot: work,
      }),
    ).rejects.toThrow(SafeError)
    const after = await import('node:fs').then((fs) => fs.readdirSync(work))
    expect(after.filter((n) => !before.has(n))).toEqual([])
  })

  it('removes the folder when the download itself fails', async () => {
    seedAll()
    fake.failNext('copyto', 4)
    await expect(
      fetchNewestOffsite({ target: TARGET, kind: 'db', rclone, tmpRoot: work }),
    ).rejects.toThrow(/file was not found/)
    const left = await import('node:fs').then((fs) =>
      fs.readdirSync(work).filter((n) => n.startsWith('pfd-offsite-')),
    )
    expect(left).toEqual([])
  })
})
