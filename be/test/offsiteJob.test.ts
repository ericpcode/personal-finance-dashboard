/**
 * backup:offsite end to end with a fake rclone and a throwaway local
 * Postgres: what is copied, what is recorded for the staleness check, and
 * what happens when it fails or is not set up. Everything is fake.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest'
import { createStaleCheckDb } from '../src/alerts/staleDb.js'
import { loadEnv } from '../src/config/env.js'
import { appSettings } from '../src/db/schema.js'
import {
  OFFSITE_KEYS,
  readOffsiteNewest,
  recordOffsiteNewest,
} from '../src/jobs/offsiteState.js'
import { kindsToCopy, runOffsiteJob } from '../scripts/backup/offsiteJob.js'
import { REPO_ROOT } from '../scripts/backup/paths.js'
import { createRclone } from '../scripts/backup/rclone.js'
import { SafeError } from '../scripts/plaidTokenLoader.js'
import { createFakeRclone, type FakeRclone } from './helpers/fakeRclone.js'
import { createThrowawayDb } from './throwawayDb.js'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>
let noTable: Awaited<ReturnType<typeof createThrowawayDb>>
beforeAll(async () => {
  ctx = await createThrowawayDb('offsite')
  noTable = await createThrowawayDb('offsitenotable')
  await noTable.db.execute(sql`drop table app_settings`)
})
afterAll(async () => {
  await ctx?.drop()
  await noTable?.drop()
})

let work: string
let local: string
let fake: FakeRclone
let logs: string[]

beforeEach(async () => {
  work = mkdtempSync(path.join(tmpdir(), 'pfd-offsite-job-'))
  local = path.join(work, 'backups')
  mkdirSync(local)
  fake = createFakeRclone({ root: path.join(work, 'remote') })
  logs = []
  await ctx.db.delete(appSettings)
})
afterEach(() => rmSync(work, { recursive: true, force: true }))

const put = (name: string) => writeFileSync(path.join(local, name), name)
const DB = 'db-20261215T030000Z.dump.enc'
const TK = 'tokens-20261208T030500Z.tokens.enc'

function job(
  extra: Record<string, string> = {},
  db: Parameters<typeof runOffsiteJob>[0]['db'] | null = ctx.db,
) {
  const env = loadEnv({
    OFFSITE_REMOTE: 'store',
    OFFSITE_PATH: 'pfd',
    OFFSITE_RCLONE_CONFIG: path.join(work, 'cfg', 'r.conf'),
    ...extra,
  })
  return runOffsiteJob({
    env,
    dir: local,
    db: db ?? undefined,
    makeRclone: (config) =>
      createRclone({
        spawner: fake.spawner,
        bin: config.bin,
        configFile: config.configFile,
        baseEnv: { PATH: '/bin' },
      }),
    log: (l) => logs.push(l),
  })
}

describe('backup:offsite', () => {
  it('copies both kinds, records what is confirmed, and reports counts', async () => {
    put(DB)
    put(TK)
    expect(await job()).toBe(0)
    expect(fake.remoteNames('store:pfd/db')).toEqual([DB])
    expect(fake.remoteNames('store:pfd/tokens')).toEqual([TK])
    expect(await readOffsiteNewest(ctx.db)).toEqual({
      db: '20261215T030000Z',
      tokens: '20261208T030500Z',
    })
    expect(logs.at(-1)).toBe(
      'Offsite copy complete: 2 uploaded, 0 already there',
    )
    // The check reads the same values through its own adapter.
    expect(await createStaleCheckDb(ctx.db).readOffsiteNewest()).toEqual({
      db: '20261215T030000Z',
      tokens: '20261208T030500Z',
    })
  })

  it('a re-run changes nothing and says so', async () => {
    put(DB)
    await job({ BACKUP_KINDS_EXPECTED: 'db' })
    const before = fake.calls.length
    await job({ BACKUP_KINDS_EXPECTED: 'db' })
    expect(logs.at(-1)).toBe(
      'Offsite copy complete: 0 uploaded, 1 already there',
    )
    expect(
      fake.calls.slice(before).filter((c) => c.args[3] === 'copyto'),
    ).toHaveLength(0)
  })

  it('follows BACKUP_KINDS_EXPECTED: the container copies db only', async () => {
    put(DB)
    put(TK)
    await job({ BACKUP_KINDS_EXPECTED: 'db' })
    expect(fake.remoteNames('store:pfd/tokens')).toEqual([])
    expect(await readOffsiteNewest(ctx.db)).toEqual({
      db: '20261215T030000Z',
      tokens: null,
    })
  })

  it('a bad BACKUP_KINDS_EXPECTED is ignored, naming it, and both are copied', async () => {
    expect(kindsToCopy({ BACKUP_KINDS_EXPECTED: 'db,oops' })).toEqual({
      kinds: ['db', 'tokens'],
      ignored: true,
    })
    put(DB)
    put(TK)
    await job({ BACKUP_KINDS_EXPECTED: 'db,oops' })
    expect(logs[0]).toBe(
      'BACKUP_KINDS_EXPECTED ignored (use db, tokens, or db,tokens)',
    )
    expect(fake.remoteNames('store:pfd/tokens')).toEqual([TK])
  })

  it('with failures it records what succeeded, then throws a safe message', async () => {
    put('db-20261201T030000Z.dump.enc')
    put(DB)
    fake.failNext('copyto', 5) // the newest fails
    const error = await job().then(
      () => null,
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(SafeError)
    expect((error as Error).message).toBe(
      'Offsite copy incomplete: 1 file(s) failed (see the lines above)',
    )
    expect((await readOffsiteNewest(ctx.db)).db).toBe('20261201T030000Z')
  })

  it('without a database it still copies and says the state was not recorded, once', async () => {
    put(DB)
    put(TK)
    expect(await job({}, null)).toBe(0)
    const notes = logs.filter((l) => l.startsWith('Offsite state not recorded'))
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('no DATABASE_URL')
    expect(fake.remoteNames('store:pfd/db')).toEqual([DB])
  })

  it('a database without the table is reported, and the copy is still done', async () => {
    put(DB)
    expect(await job({ BACKUP_KINDS_EXPECTED: 'db' }, noTable.db)).toBe(0)
    expect(logs).toContain(
      'Offsite state not recorded (table missing: run db:migrate)',
    )
    expect(fake.remoteNames('store:pfd/db')).toEqual([DB])
  })

  it('refuses a config file inside the repository, without printing its path', async () => {
    put(DB)
    const inside = path.join(REPO_ROOT, 'oops-rclone.conf')
    const error = await job({ OFFSITE_RCLONE_CONFIG: inside }).then(
      () => null,
      (e: Error) => e,
    )
    expect(error?.message).toBe(
      'OFFSITE_RCLONE_CONFIG is inside the repository; choose a folder outside it',
    )
    expect(fake.calls).toHaveLength(0)
  })

  it('names a missing setting without calling rclone', async () => {
    const env = loadEnv({ OFFSITE_REMOTE: 'store' })
    await expect(
      runOffsiteJob({
        env,
        dir: local,
        makeRclone: () => {
          throw new Error('must not be called')
        },
        log: () => {},
      }),
    ).rejects.toThrow('OFFSITE_RCLONE_CONFIG is not set')
  })

  it('never prints the remote, folder, config path, or a file name', async () => {
    put(DB)
    put(TK)
    await job({ OFFSITE_REMOTE: 'mysecretremote', OFFSITE_PATH: 'secretdir' })
    const text = logs.join('\n')
    expect(text).not.toMatch(/mysecretremote|secretdir|r\.conf|20261/)
  })
})

describe('what is remembered (app_settings)', () => {
  it('stores one stamp per kind and replaces it, never adding rows', async () => {
    await recordOffsiteNewest(ctx.db, 'db', '20261201T030000Z')
    await recordOffsiteNewest(ctx.db, 'db', '20261208T030000Z')
    const rows = await ctx.db.select().from(appSettings)
    expect(rows.map((r) => [r.key, r.value])).toEqual([
      [OFFSITE_KEYS.db, '20261208T030000Z'],
    ])
    expect(await readOffsiteNewest(ctx.db)).toEqual({
      db: '20261208T030000Z',
      tokens: null,
    })
  })

  it('refuses a value that is not a stamp', async () => {
    expect(await recordOffsiteNewest(ctx.db, 'db', 'db-x.dump.enc')).toBe(
      'unreadable',
    )
    expect(await recordOffsiteNewest(ctx.db, 'db', '2026-12-15')).toBe(
      'unreadable',
    )
    expect(await ctx.db.select().from(appSettings)).toHaveLength(0)
  })

  it('reads a hand-edited bad value as none', async () => {
    await ctx.db
      .insert(appSettings)
      .values({ key: OFFSITE_KEYS.tokens, value: 'tomorrow' })
    expect((await readOffsiteNewest(ctx.db)).tokens).toBeNull()
  })

  it('reports a missing table by kind, not by error text', async () => {
    expect(
      await recordOffsiteNewest(noTable.db, 'db', '20261201T030000Z'),
    ).toBe('table_missing')
  })

  it('does not disturb the active runner setting', async () => {
    await ctx.db
      .insert(appSettings)
      .values({ key: 'jobs_active_runner', value: 'local' })
    await recordOffsiteNewest(ctx.db, 'tokens', '20261201T030500Z')
    const rows = await ctx.db.select().from(appSettings)
    expect(rows.map((r) => r.key).sort()).toEqual([
      'jobs_active_runner',
      'offsite_newest_tokens',
    ])
  })
})
