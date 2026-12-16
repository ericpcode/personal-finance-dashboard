/**
 * Decide what an unexpected error means, without ever using its text in
 * anything we output. The error is only inspected: its SQLSTATE code, its
 * class name, and where in our own code it was thrown. Every value that
 * reaches a log or a response is either from the closed catalog or checked
 * against a strict pattern first, so a message, SQL, parameter, row value, or
 * absolute path cannot get through.
 */
import { isAbsolute, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { LogDetail, Reason } from './errorCatalog.js'

export interface Classified {
  code: 'internal_error' | 'service_unavailable' | 'invalid_request'
  /** 503 only. Chosen here, never taken from the error. */
  reason?: Reason
  /** Log-only context for a rejection the framework made itself. */
  detail?: LogDetail
  /** A 5-character Postgres SQLSTATE, or nothing. */
  sqlstate?: string
  /** The error's class name, if it looks like one. */
  errorName?: string
  /** "relative/path.ts:42": the first frame inside this project. */
  at?: string
}

/** Network error codes Node reports when the database cannot be reached. */
const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EPIPE',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
])

/** Postgres: a table, column, function, type, or schema the code expects is missing. */
const SCHEMA_SQLSTATES = new Set(['42703', '42P01', '42883', '42704', '3F000'])
/** Postgres: cannot connect or the connection was closed (shutdown, crash, limits). */
const UNAVAILABLE_SQLSTATES = new Set([
  '57P01',
  '57P02',
  '57P03',
  '53300',
  '3D000',
])

const SQLSTATE = /^[0-9A-Z]{5}$/
const ERROR_NAME = /^[A-Z][A-Za-z0-9]{0,39}$/
/** Driver errors that carry no code. Matched against the text, never logged. */
const CONNECTION_TEXT =
  /connection terminated|timeout exceeded when trying to connect|connection error|ended unexpectedly/i

function reasonFor(sqlstate: string | undefined): Reason | undefined {
  if (!sqlstate) return undefined
  if (SCHEMA_SQLSTATES.has(sqlstate)) return 'schema_out_of_date'
  if (sqlstate === '57014') return 'query_timeout'
  if (
    UNAVAILABLE_SQLSTATES.has(sqlstate) ||
    sqlstate.startsWith('08') ||
    sqlstate.startsWith('28')
  ) {
    return 'database_unavailable'
  }
  return undefined
}

/**
 * The first stack frame inside this project, as "relative/path.ts:42". Only
 * "at ..." frame lines are read. Frames outside the project folder, in
 * node_modules, in Node itself, or with an unusual path are skipped, so an
 * absolute path never comes out.
 */
export function sourceLocation(
  stack: unknown,
  cwd: string = process.cwd(),
): string | undefined {
  if (typeof stack !== 'string') return undefined
  const lines = stack.split('\n').slice(0, 60)
  for (const line of lines) {
    const frame = /^\s*at\s+(.*)$/.exec(line)
    if (!frame?.[1]) continue
    let spec = frame[1].trim().replace(/^async\s+/, '')
    // "fn (path:1:2)" -> "path:1:2"
    if (spec.endsWith(')')) spec = spec.slice(spec.lastIndexOf('(') + 1, -1)
    const parts = /^(.*):(\d+):\d+$/.exec(spec)
    const [, path, lineNumber] = parts ?? []
    if (!path || !lineNumber || path.startsWith('node:')) continue
    let file = path
    try {
      if (file.startsWith('file://')) file = fileURLToPath(file)
    } catch {
      continue
    }
    if (!isAbsolute(file)) continue
    const rel = relative(cwd, file)
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) continue
    const normalized = rel.split(sep).join('/')
    if (normalized.split('/').includes('node_modules')) continue
    if (!/^[A-Za-z0-9_./-]{1,120}$/.test(normalized)) continue
    return `${normalized}:${lineNumber}`
  }
  return undefined
}

/**
 * The error and the errors it wraps. Drizzle throws its own Error with the
 * driver's error (the one holding the SQLSTATE) in `cause`. Capped, and safe
 * against a cause that points back at itself.
 */
function causeChain(error: unknown): Record<string, unknown>[] {
  const chain: Record<string, unknown>[] = []
  let current: unknown = error
  while (
    typeof current === 'object' &&
    current !== null &&
    chain.length < 4 &&
    !chain.includes(current as Record<string, unknown>)
  ) {
    chain.push(current as Record<string, unknown>)
    current = (current as Record<string, unknown>).cause
  }
  return chain
}

export function classifyError(
  error: unknown,
  cwd: string = process.cwd(),
): Classified {
  const chain = causeChain(error)
  const obj = chain[0] ?? {}
  const rawCode = chain
    .map((e) => e.code)
    .find((c): c is string => typeof c === 'string')
  const network = rawCode !== undefined && NETWORK_CODES.has(rawCode)
  const sqlstate =
    !network && rawCode !== undefined && SQLSTATE.test(rawCode)
      ? rawCode
      : undefined
  const errorName =
    typeof obj.name === 'string' && ERROR_NAME.test(obj.name)
      ? obj.name
      : undefined
  // The thrown error's own stack first (it points into our code); the driver's
  // is mostly node_modules, but is a fallback.
  const at = chain.map((e) => sourceLocation(e.stack, cwd)).find(Boolean)
  const base = {
    ...(sqlstate && { sqlstate }),
    ...(errorName && { errorName }),
    ...(at && { at }),
  }

  let reason: Reason | undefined = reasonFor(sqlstate)
  if (!reason && network) reason = 'database_unavailable'
  if (!reason && !sqlstate) {
    // Matched against the text only. The text is never output.
    const text = chain
      .map((e) => e.message)
      .filter((m) => typeof m === 'string')
    if (text.some((m) => CONNECTION_TEXT.test(m))) {
      reason = 'database_unavailable'
    }
  }
  if (reason) return { ...base, code: 'service_unavailable', reason }

  // The framework (for example a malformed URL) already decided it is the
  // caller's mistake: keep that as a 400 instead of calling it a server bug.
  const status = obj.status ?? obj.statusCode
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return { ...base, code: 'invalid_request', detail: 'framework_rejected' }
  }
  return { ...base, code: 'internal_error' }
}
