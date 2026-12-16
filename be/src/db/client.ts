import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { loadEnv, requireDatabaseUrl } from '../config/env.js'
import * as schema from './schema.js'

export type Database = NodePgDatabase<typeof schema>

/**
 * Create a connection pool and Drizzle client. Nothing connects until the
 * first query, so importing this module doesn't need a database.
 */
export function createDb(
  connectionString?: string,
  poolOptions: Omit<pg.PoolConfig, 'connectionString'> = {},
): {
  db: Database
  pool: pg.Pool
} {
  const pool = new pg.Pool({
    ...poolOptions,
    connectionString: connectionString ?? requireDatabaseUrl(loadEnv()),
  })
  return { db: drizzle(pool, { schema }), pool }
}
