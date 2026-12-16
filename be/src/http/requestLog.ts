/**
 * One structured log line per request, and the server-generated ref that ties
 * a response to it.
 *
 * What a line may contain: the level, the time the response finished (UTC,
 * ISO 8601 with a Z; see logging/timestamp.ts), the method (from a fixed list), the route pattern
 * (never the query string, and nothing the caller typed: an unmatched path is
 * shown as "-"), the status, a catalog code and reason, the ref, the duration,
 * and for 5xx a SQLSTATE, a class name, and a project-relative source
 * location. Nothing else is ever added: no headers, bodies, tokens, query
 * values, error messages, SQL, or absolute paths.
 */
import { randomBytes } from 'node:crypto'
import type { Request, RequestHandler, Response } from 'express'
import { logTime, type Clock } from '../logging/timestamp.js'
import {
  REASONS,
  type ErrorCode,
  type LogDetail,
  type Reason,
} from './errorCatalog.js'

export type LogLevel = 'info' | 'warn' | 'error'
export type Logger = (level: LogLevel, line: string) => void

/** info to stdout, warn and error to stderr. */
export const consoleLogger: Logger = (level, line) => {
  console[level](line)
}

/** What the error handler learned, for the line this request will log. */
export interface Diagnostics {
  code: ErrorCode
  reason?: Reason
  detail?: LogDetail
  sqlstate?: string
  errorName?: string
  at?: string
}

interface RequestMeta {
  ref: string
  mount: string
  diagnostics?: Diagnostics
}

const metas = new WeakMap<Response, RequestMeta>()

function metaOf(res: Response): RequestMeta {
  let meta = metas.get(res)
  if (!meta) {
    // Always generated here, never read from the request: a caller-supplied
    // id could carry anything into the logs.
    meta = { ref: randomBytes(4).toString('hex'), mount: '' }
    metas.set(res, meta)
  }
  return meta
}

export const requestRef = (res: Response): string => metaOf(res).ref

export function recordDiagnostics(res: Response, diagnostics: Diagnostics) {
  metaOf(res).diagnostics = diagnostics
}

/** Remember where the API router is mounted (Express forgets it on errors). */
export function recordMount(res: Response, baseUrl: string) {
  metaOf(res).mount = baseUrl
}

const METHODS = new Set([
  'GET',
  'HEAD',
  'OPTIONS',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
])

function routeOf(req: Request, res: Response): string {
  const pattern: unknown = req.route?.path
  return typeof pattern === 'string' ? `${metaOf(res).mount}${pattern}` : '-'
}

const levelFor = (status: number): LogLevel =>
  status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info'

const SAFE_VALUE = /^[A-Za-z0-9_./:-]+$/

/** key=value pairs; a value with spaces (only fixed hints) is quoted. */
export function formatLine(
  fields: Record<string, string | number | undefined>,
): string {
  return Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => {
      const text = String(value)
      return `${key}=${SAFE_VALUE.test(text) ? text : `"${text.replace(/["\\\n\r]/g, '')}"`}`
    })
    .join(' ')
}

/**
 * Assigns the ref (also sent as the X-Request-Id header) and writes the one
 * line for the request when the response ends. /health is skipped: it is
 * polled constantly and says nothing.
 */
export function requestLogger(
  log: Logger = consoleLogger,
  now?: Clock,
): RequestHandler {
  return (req, res, next) => {
    if (req.path === '/health') {
      next()
      return
    }
    const started = process.hrtime.bigint()
    const meta = metaOf(res)
    res.set('X-Request-Id', meta.ref)

    res.on('close', () => {
      const status = res.statusCode
      const d = meta.diagnostics
      const failed = status >= 500
      const line = formatLine({
        level: levelFor(status),
        // Right after level, so a line still starts with `level=`.
        time: logTime(now),
        method: METHODS.has(req.method) ? req.method : 'OTHER',
        route: routeOf(req, res),
        status,
        code: d?.code,
        reason: d?.reason,
        detail: d?.detail,
        ref: meta.ref,
        ms: Math.round(Number(process.hrtime.bigint() - started) / 1e6),
        aborted: res.writableFinished ? undefined : 'yes',
        sqlstate: failed ? d?.sqlstate : undefined,
        error: failed ? d?.errorName : undefined,
        at: failed ? d?.at : undefined,
        hint: d?.reason ? REASONS[d.reason].hint : undefined,
      })
      log(levelFor(status), line)
    })
    next()
  }
}
