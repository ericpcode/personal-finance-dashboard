/**
 * The active-runner setting and the jobs:runner command against real
 * Postgres: the table's own rules, reading and writing, and the failure
 * kinds. The databases are throwaway and local, and all values are fake.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb } from '../src/db/client.js'
import { appSettings } from '../src/db/schema.js'
import { runnerCommand, USAGE } from '../src/jobs/runnerCommand.js'
import {
  RUNNER_KEY,
  readRunnerSetting,
  writeRunnerSetting,
} from '../src/jobs/runnerSetting.js'
import { createThrowawayDb } from './throwawayDb.js'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>
let noTable: Awaited<ReturnType<typeof createThrowawayDb>>
beforeAll(async () => {
  ctx = await createThrowawayDb('runner')
  noTable = await createThrowawayDb('runnernotable')
  await noTable.db.execute(sql`drop table app_settings`)
})
afterAll(async () => {
  await ctx?.drop()
  await noTable?.drop()
})

const clear = () => ctx.db.delete(appSettings)

describe('the app_settings table', () => {
  it('stores only the two runner words under jobs_active_runner', async () => {
    await clear()
    await expect(
      ctx.db.insert(appSettings).values({ key: RUNNER_KEY, value: 'prod' }),
    ).rejects.toThrow()
    await expect(
      ctx.db.insert(appSettings).values({ key: RUNNER_KEY, value: 'Local' }),
    ).rejects.toThrow()
    await expect(
      ctx.db.insert(appSettings).values({ key: RUNNER_KEY, value: '' }),
    ).rejects.toThrow()
    expect(await ctx.db.select().from(appSettings)).toEqual([])
    for (const value of ['local', 'container']) {
      await clear()
      await ctx.db.insert(appSettings).values({ key: RUNNER_KEY, value })
    }
  })

  it('rejects a key that is not a plain lowercase name', async () => {
    for (const key of ['Jobs', '1abc', 'has space', '', 'a'.repeat(41)]) {
      await expect(
        ctx.db.insert(appSettings).values({ key, value: 'x' }),
        key,
      ).rejects.toThrow()
    }
  })
})

describe('readRunnerSetting and writeRunnerSetting', () => {
  it('no row reads as unset', async () => {
    await clear()
    expect(await readRunnerSetting(ctx.db)).toEqual({ kind: 'unset' })
  })

  it('reads what was written, and a second write replaces it', async () => {
    await clear()
    const t1 = new Date('2026-12-16T10:00:00Z')
    const t2 = new Date('2026-12-16T11:00:00Z')
    expect(await writeRunnerSetting(ctx.db, 'container', t1)).toBeNull()
    expect(await readRunnerSetting(ctx.db)).toEqual({
      kind: 'set',
      runner: 'container',
    })
    expect(await writeRunnerSetting(ctx.db, 'local', t2)).toBeNull()
    expect(await readRunnerSetting(ctx.db)).toEqual({
      kind: 'set',
      runner: 'local',
    })
    const rows = await ctx.db.select().from(appSettings)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.updatedAt).toEqual(t2)
  })

  it('a missing table is table_missing, for reads and writes', async () => {
    expect(await readRunnerSetting(noTable.db)).toEqual({
      kind: 'table_missing',
    })
    expect(await writeRunnerSetting(noTable.db, 'local')).toBe('table_missing')
  })

  it('an unreachable database is unreadable, for reads and writes', async () => {
    const dead = createDb('postgres://u:SECRET_PW@127.0.0.1:1/db', {
      connectionTimeoutMillis: 2_000,
    })
    dead.pool.on('error', () => {})
    try {
      expect(await readRunnerSetting(dead.db)).toEqual({ kind: 'unreadable' })
      expect(await writeRunnerSetting(dead.db, 'local')).toBe('unreadable')
    } finally {
      await dead.pool.end()
    }
  })

  it('a value the table should never hold (edited by hand) is unreadable', async () => {
    await clear()
    await ctx.db.execute(
      sql`alter table app_settings drop constraint app_settings_runner_valid`,
    )
    try {
      await ctx.db
        .insert(appSettings)
        .values({ key: RUNNER_KEY, value: 'prod' })
      expect(await readRunnerSetting(ctx.db)).toEqual({ kind: 'unreadable' })
    } finally {
      await clear()
      await ctx.db.execute(
        sql`alter table app_settings add constraint app_settings_runner_valid check (key <> 'jobs_active_runner' or value in ('local', 'container'))`,
      )
    }
  })
})

describe('jobs:runner command', () => {
  async function run(
    args: string[],
    db: Parameters<typeof runnerCommand>[1] = ctx.db,
  ) {
    const lines: string[] = []
    const code = await runnerCommand(args, db, (l) => lines.push(l))
    return { code, lines }
  }

  it('--show with no row, then --set and --show for each runner', async () => {
    await clear()
    expect(await run(['--show'])).toEqual({
      code: 0,
      lines: ['active runner: local (default, no row)'],
    })
    expect(await run(['--set', 'container'])).toEqual({
      code: 0,
      lines: ['active runner set to container'],
    })
    expect(await run(['--show'])).toEqual({
      code: 0,
      lines: ['active runner: container'],
    })
    expect(await run(['--set', 'local'])).toEqual({
      code: 0,
      lines: ['active runner set to local'],
    })
    expect(await run(['--show'])).toEqual({
      code: 0,
      lines: ['active runner: local'],
    })
  })

  it('bad usage prints the usage line and exits 2, changing nothing', async () => {
    await clear()
    for (const args of [
      [],
      ['--show', 'extra'],
      ['--set'],
      ['--set', 'prod'],
      ['--set', 'Local'],
      ['--set', 'local', 'extra'],
      ['show'],
      ['--delete'],
    ]) {
      expect(await run(args), args.join(' ')).toEqual({
        code: 2,
        lines: [USAGE],
      })
    }
    expect(await ctx.db.select().from(appSettings)).toEqual([])
  })

  it('a missing table exits 1 with a fixed line', async () => {
    expect(await run(['--show'], noTable.db)).toEqual({
      code: 1,
      lines: ['active runner: unknown (table missing, run db:migrate first)'],
    })
    expect(await run(['--set', 'container'], noTable.db)).toEqual({
      code: 1,
      lines: ['not changed (table missing, run db:migrate first)'],
    })
  })

  it('an unreachable database exits 1 with a fixed line and no details', async () => {
    const dead = createDb('postgres://u:SECRET_PW@127.0.0.1:1/SECRET_DB', {
      connectionTimeoutMillis: 2_000,
    })
    dead.pool.on('error', () => {})
    try {
      const shown = await run(['--show'], dead.db)
      const set = await run(['--set', 'local'], dead.db)
      expect(shown).toEqual({
        code: 1,
        lines: ['active runner: unknown (database unreachable)'],
      })
      expect(set).toEqual({
        code: 1,
        lines: ['not changed (database unreachable)'],
      })
      expect(JSON.stringify([shown, set])).not.toContain('SECRET')
    } finally {
      await dead.pool.end()
    }
  })
})
