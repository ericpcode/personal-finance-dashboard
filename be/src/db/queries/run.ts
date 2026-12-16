import type { SQL } from 'drizzle-orm'
import type { Database } from '../client.js'

/** The slice of the database handle the query functions need. */
export type Db = Pick<Database, 'execute'>

/**
 * Run a raw SQL query and return its rows. Every query in this folder casts
 * dates and money to text, so values arrive as strings exactly as stored:
 * nothing here ever turns a numeric into a JS number.
 */
export async function rows<T extends Record<string, unknown>>(
  db: Db,
  query: SQL,
): Promise<T[]> {
  const result = await db.execute<T>(query)
  return result.rows as T[]
}
