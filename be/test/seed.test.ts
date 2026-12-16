import { afterEach, describe, expect, it } from 'vitest'
import { seedFakeData } from '../src/db/seed/fakeData.js'
import { createThrowawayDb } from './throwawayDb.js'

describe('seedFakeData guards', () => {
  const open: { drop: () => Promise<void> }[] = []
  afterEach(async () => {
    for (const db of open.splice(0)) await db.drop()
  })

  it('seeds a database whose name contains "test", once', async () => {
    const ctx = await createThrowawayDb('seed')
    open.push(ctx)
    expect(ctx.name).toContain('test')
    await seedFakeData(ctx.db)
    const { rows } = await ctx.pool.query(
      'select count(*)::int as n from transactions',
    )
    expect(rows[0].n).toBe(14)
    // A second run would mix data: refused.
    await expect(seedFakeData(ctx.db)).rejects.toThrow(/already has data/)
  })

  it('refuses a database whose name does not contain "test"', async () => {
    const ctx = await createThrowawayDb('seed')
    open.push(ctx)
    // Stand in for a production database: ask for a name without "test".
    const fake = {
      ...ctx.db,
      execute: async () => ({ rows: [{ name: 'neondb' }] }),
    }
    await expect(seedFakeData(fake as never)).rejects.toThrow(
      /name does not contain "test"/,
    )
    const { rows } = await ctx.pool.query(
      'select count(*)::int as n from accounts',
    )
    expect(rows[0].n).toBe(0)
  })
})
