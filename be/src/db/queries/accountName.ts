import { sql } from 'drizzle-orm'

/**
 * The name to show for an account: its nickname if the owner set one, else
 * the bank-provided name. One definition, so every query agrees. Queries that
 * use it must alias the accounts table as `a`.
 */
export const accountDisplayName = sql`coalesce(nullif(btrim(a.nickname, E' \t\r\n'), ''), a.name)`
