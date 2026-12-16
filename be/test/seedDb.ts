import { seedFakeData } from '../src/db/seed/fakeData.js'
import { createThrowawayDb } from './throwawayDb.js'

/** A throwaway database already holding the fake seed data. */
export async function seedFakeDb() {
  const ctx = await createThrowawayDb()
  try {
    await seedFakeData(ctx.db)
  } catch (error) {
    await ctx.drop()
    throw error
  }
  return ctx
}
