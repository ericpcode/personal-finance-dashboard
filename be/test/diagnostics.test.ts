/**
 * Real Postgres through real Drizzle: the failures the error diagnostics exist
 * for. Drizzle wraps the driver's error, so only a real database proves the
 * SQLSTATE is still found. All data is fake; the database is a throwaway.
 */
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../src/http/app.js'
import type { LogLevel } from '../src/http/requestLog.js'
import { createThrowawayDb } from './throwawayDb.js'

let ctx: Awaited<ReturnType<typeof createThrowawayDb>>
const lines: { level: LogLevel; text: string }[] = []
const app = () =>
  createApp({
    db: ctx.db,
    log: (level, text) => lines.push({ level, text }),
  })

beforeAll(async () => {
  ctx = await createThrowawayDb('diag')
})
afterAll(async () => {
  await ctx?.drop()
})

describe('a database that is behind this build', () => {
  it('a missing column is a 503 schema_out_of_date, not a 500', async () => {
    // The incident this was built for: code expects accounts.nickname.
    await ctx.pool.query('alter table accounts drop column nickname cascade')
    lines.length = 0
    const res = await request(app()).get('/api/accounts')
    expect(res.status).toBe(503)
    expect(res.body.error).toMatchObject({
      status: 503,
      code: 'service_unavailable',
      reason: 'schema_out_of_date',
      message: 'The service is temporarily unavailable.',
    })
    expect(lines).toHaveLength(1)
    expect(lines[0]?.level).toBe('error')
    expect(lines[0]?.text).toContain('reason=schema_out_of_date')
    expect(lines[0]?.text).toContain('sqlstate=42703')
    expect(lines[0]?.text).toContain('hint="run npm run db:migrate"')
    expect(lines[0]?.text).toContain(`ref=${res.body.error.ref}`)
    // The column name came from the database's error: it stays out.
    expect(JSON.stringify([res.body, res.headers, lines])).not.toMatch(
      /nickname|select |Failed query/i,
    )
  })

  it('a missing table is the same', async () => {
    await ctx.pool.query('drop table holdings cascade')
    lines.length = 0
    const res = await request(app()).get('/api/holdings')
    expect(res.status).toBe(503)
    expect(res.body.error.reason).toBe('schema_out_of_date')
    expect(lines[0]?.text).toContain('sqlstate=42P01')
    expect(JSON.stringify([res.body, lines])).not.toMatch(
      /relation|does not exist|Failed query|select /i,
    )
  })
})
