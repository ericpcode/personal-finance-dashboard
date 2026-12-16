/**
 * API errors. Every error response is
 * { error: { status, code, reason?, message, ref, fields? } } built from the
 * closed catalog in errorCatalog.ts: the message is fixed text, `reason`
 * appears only on 503, and `fields` (400 only) names query parameters, never
 * their values. Nothing from a caught error (message, stack, SQL, parameters,
 * row data) ever reaches a response or a log; see classify.ts and
 * requestLog.ts for what is allowed through.
 */
import type { ErrorRequestHandler, RequestHandler } from 'express'
import { classifyError, sourceLocation } from './classify.js'
import {
  ERROR_CATALOG,
  type ErrorCode,
  type LogDetail,
  type Reason,
} from './errorCatalog.js'
import { recordDiagnostics, requestRef } from './requestLog.js'

export type { ErrorCode } from './errorCatalog.js'

/** An error to send to the caller as is. Only names fields, never values. */
export class ApiError extends Error {
  readonly code: ErrorCode
  /** Names of the query parameters that were wrong (400 only). */
  readonly fields: string[]
  /** Goes in the log line only, never in the response. */
  readonly detail?: LogDetail

  constructor(code: ErrorCode, fields: string[] = [], detail?: LogDetail) {
    super(ERROR_CATALOG[code].message)
    this.code = code
    this.fields = fields
    this.detail = detail
  }
}

export function errorBody(
  code: ErrorCode,
  ref: string,
  extra: { reason?: Reason; fields?: string[] } = {},
) {
  const { status, message } = ERROR_CATALOG[code]
  return {
    error: {
      status,
      code,
      ...(extra.reason ? { reason: extra.reason } : {}),
      message,
      ref,
      ...(code === 'invalid_request' && extra.fields?.length
        ? { fields: extra.fields }
        : {}),
    },
  }
}

/** Any path no route answered (and any other method on an API path). */
export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new ApiError('not_found', [], 'unknown_route'))
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  let code: ErrorCode
  let reason: Reason | undefined
  let fields: string[] = []
  let detail: LogDetail | undefined
  let more: { sqlstate?: string; errorName?: string; at?: string } = {}

  if (error instanceof ApiError) {
    code = error.code
    fields = error.fields
    detail = error.detail
    if (ERROR_CATALOG[code].status >= 500) {
      const at = sourceLocation(error.stack)
      more = at ? { at } : {}
    }
  } else {
    const classified = classifyError(error)
    code = classified.code
    reason = classified.reason
    detail = classified.detail
    more = {
      sqlstate: classified.sqlstate,
      errorName: classified.errorName,
      at: classified.at,
    }
  }

  recordDiagnostics(res, { code, reason, detail, ...more })
  if (res.headersSent) {
    // Too late to send a body: let Express end the connection.
    next(error)
    return
  }
  res
    .status(ERROR_CATALOG[code].status)
    .json(errorBody(code, requestRef(res), { reason, fields }))
}
