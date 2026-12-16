import { z } from 'zod'

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.url().optional(),
})

export type Env = z.infer<typeof envSchema>

/**
 * Parse and validate environment variables. Error messages name the variable
 * only; values are never included, so secrets can't leak into logs.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source)
  if (!result.success) {
    const names = result.error.issues.map((issue) => issue.path.join('.'))
    throw new Error(`Invalid environment variables: ${names.join(', ')}`)
  }
  return result.data
}

/** Return DATABASE_URL, or throw if it isn't set. */
export function requireDatabaseUrl(env: Env): string {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set')
  }
  return env.DATABASE_URL
}
