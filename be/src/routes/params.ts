/**
 * Query parameter validation shared by the routes. Every route parses its
 * whole query with a strict Zod schema (unknown parameters are rejected),
 * and a failure reports only the parameter names.
 */
import type { Request } from 'express'
import { z } from 'zod'
import { isIsoDate, isIsoMonth } from '../config/time.js'
import { ApiError } from '../http/errors.js'

export const isoDate = z.string().refine(isIsoDate)
export const isoMonth = z.string().refine(isIsoMonth)
/** Any 8-4-4-4-12 hex id; Postgres decides whether a row has it. */
export const uuid = z.guid()
export const flowTypeParam = z.enum(['income', 'expense', 'transfer'])

/** "true" or "false" only. */
export const boolParam = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')

export function parseQuery<S extends z.ZodType>(
  schema: S,
  req: Request,
): z.output<S> {
  const result = schema.safeParse(req.query)
  if (!result.success) {
    const fields = [
      ...new Set(
        result.error.issues.flatMap((issue) => {
          // An unknown key is reported by its name, which the caller sent.
          if (issue.code === 'unrecognized_keys') {
            return issue.keys.map((k) => k.slice(0, 40))
          }
          return [String(issue.path[0] ?? 'query')]
        }),
      ),
    ]
    throw new ApiError('invalid_request', fields)
  }
  return result.data
}

/**
 * Reject a range that runs backwards or is longer than `maxSpan` (days for
 * dates, months for months), after defaults are filled in.
 */
export function assertRange(
  from: string,
  to: string,
  span: (from: string, to: string) => number,
  maxSpan: number,
): void {
  if (from > to || span(from, to) > maxSpan) {
    throw new ApiError('invalid_request', ['from', 'to'])
  }
}
