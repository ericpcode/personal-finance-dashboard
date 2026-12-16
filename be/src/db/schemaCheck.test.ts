import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createThrowawayDb } from '../../test/throwawayDb.js'
import type { LogLevel } from '../http/requestLog.js'
import {
  checkSchema,
  DEFAULT_JOURNAL,
  logSchemaStatus,
  type SchemaStatus,
} from './schemaCheck.js'

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pfd-journal-'))
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function journal(name: string, contents: string) {
  await mkdir(join(dir, name), { recursive: true })
  const file = join(dir, name, '_journal.json')
  await writeFile(file, contents)
  return pathToFileURL(file)
}
const entries = (...whens: number[]) =>
  JSON.stringify({ entries: whens.map((when) => ({ when })) })
const dbReturning = (last: string | null) =>
  ({ execute: () => Promise.resolve({ rows: [{ last }] }) }) as never
const dbFailing = (error: unknown) =>
  ({ execute: () => Promise.reject(error) }) as never

describe('checkSchema (fake database)', () => {
  it('is up to date when the newest applied migration is the newest in the journal', async () => {
    const url = await journal('a', entries(100, 200, 300))
    expect(await checkSchema(dbReturning('300'), url)).toEqual({
      state: 'up_to_date',
    })
  })

  it('counts the journal entries newer than the newest applied one', async () => {
    const url = await journal('b', entries(100, 200, 300))
    expect(await checkSchema(dbReturning('100'), url)).toEqual({
      state: 'behind',
      pending: 2,
    })
  })

  it('an empty bookkeeping table means every migration is pending', async () => {
    const url = await journal('c', entries(100, 200))
    expect(await checkSchema(dbReturning(null), url)).toEqual({
      state: 'behind',
      pending: 2,
    })
  })

  it('a database ahead of this build is not "behind"', async () => {
    const url = await journal('d', entries(100))
    expect((await checkSchema(dbReturning('999'), url)).state).toBe(
      'up_to_date',
    )
  })

  it('handles timestamps larger than a JS number can hold exactly', async () => {
    const url = await journal('e', entries(1700000000000))
    expect((await checkSchema(dbReturning('1700000000001'), url)).state).toBe(
      'up_to_date',
    )
  })

  it('no bookkeeping table (42P01) means not migrated', async () => {
    const url = await journal('f', entries(100))
    expect(
      await checkSchema(
        dbFailing(Object.assign(new Error('x'), { code: '42P01' })),
        url,
      ),
    ).toEqual({ state: 'not_migrated' })
  })

  it('an unreachable database is unknown, not a crash', async () => {
    const url = await journal('g', entries(100))
    expect(
      await checkSchema(
        dbFailing(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })),
        url,
      ),
    ).toEqual({ state: 'unknown', reason: 'database_unavailable' })
    expect(await checkSchema(dbFailing(new Error('x')), url)).toEqual({
      state: 'unknown',
      reason: 'query_failed',
    })
  })

  it('a missing or damaged journal is unknown, never a crash', async () => {
    const missing = pathToFileURL(join(dir, 'nope', '_journal.json'))
    const results = [
      await checkSchema(dbReturning('1'), missing),
      await checkSchema(dbReturning('1'), await journal('h', 'not json')),
      await checkSchema(dbReturning('1'), await journal('i', '{}')),
      await checkSchema(
        dbReturning('1'),
        await journal('j', JSON.stringify({ entries: [{ when: 'x' }] })),
      ),
    ]
    for (const r of results) {
      expect(r).toEqual({ state: 'unknown', reason: 'journal_unreadable' })
    }
  })

  it('the default journal is the real one in be/migrations', async () => {
    const status = await checkSchema(dbReturning('0'), DEFAULT_JOURNAL)
    expect(status.state).toBe('behind')
  })
})

describe('logSchemaStatus', () => {
  const run = (status: SchemaStatus) => {
    const out: { level: LogLevel; text: string }[] = []
    logSchemaStatus(status, (level, text) => out.push({ level, text }))
    return out
  }

  it('says what to do when the schema is behind, at error level', () => {
    const [line] = run({ state: 'behind', pending: 2 })
    expect(line?.level).toBe('error')
    expect(line?.text).toContain('event=startup_schema')
    expect(line?.text).toContain('pending=2')
    expect(line?.text).toContain('npm run db:migrate')
  })

  it('uses error for not migrated, warn for unknown, info for up to date', () => {
    expect(run({ state: 'not_migrated' })[0]?.level).toBe('error')
    expect(
      run({ state: 'unknown', reason: 'journal_unreadable' })[0]?.level,
    ).toBe('warn')
    expect(run({ state: 'up_to_date' })[0]?.level).toBe('info')
  })
})

describe('checkSchema (real migrated database)', () => {
  let ctx: Awaited<ReturnType<typeof createThrowawayDb>>
  beforeAll(async () => {
    ctx = await createThrowawayDb('schema')
  })
  afterAll(async () => {
    await ctx?.drop()
  })

  it('is up to date after the migrations ran', async () => {
    expect(await checkSchema(ctx.db)).toEqual({ state: 'up_to_date' })
  })

  it('is behind by one when the newest migration is not recorded', async () => {
    await ctx.pool.query(
      'delete from drizzle.__drizzle_migrations where id = (select max(id) from drizzle.__drizzle_migrations)',
    )
    expect(await checkSchema(ctx.db)).toEqual({ state: 'behind', pending: 1 })
  })

  it('is not migrated when the bookkeeping table is gone', async () => {
    await ctx.pool.query('drop table drizzle.__drizzle_migrations')
    expect(await checkSchema(ctx.db)).toEqual({ state: 'not_migrated' })
  })
})
