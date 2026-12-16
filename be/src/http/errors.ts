/**
 * API errors. Responses are { error: { code, message } } with a fixed set of
 * codes and generic messages. Nothing from a caught error (message, stack,
 * SQL, parameters, row data) ever reaches a response or a log.
 */
import type { ErrorRequestHandler, RequestHandler } from 'express'

export type ErrorCode =
  'invalid_request' | 'unauthorized' | 'not_found' | 'internal_error'

const STATUS: Record<ErrorCode, number> = {
  invalid_request: 400,
  unauthorized: 401,
  not_found: 404,
  internal_error: 500,
}

const MESSAGE: Record<ErrorCode, string> = {
  invalid_request: 'The request is not valid.',
  unauthorized: 'Authentication is required.',
  not_found: 'Not found.',
  internal_error: 'Something went wrong.',
}

/** An error to send to the caller as is. Only names fields, never values. */
export class ApiError extends Error {
  readonly code: ErrorCode
  /** Names of the query parameters that were wrong. */
  readonly fields: string[]

  constructor(code: ErrorCode, fields: string[] = []) {
    super(MESSAGE[code])
    this.code = code
    this.fields = fields
  }
}

export function errorBody(code: ErrorCode, fields: string[] = []) {
  return {
    error: {
      code,
      message: MESSAGE[code],
      ...(fields.length > 0 ? { fields } : {}),
    },
  }
}

/** Any path under /api that no route answered (including other methods). */
export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(STATUS.not_found).json(errorBody('not_found'))
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error)
    return
  }
  if (error instanceof ApiError) {
    res.status(STATUS[error.code]).json(errorBody(error.code, error.fields))
    return
  }
  // The error itself is deliberately not logged: it can carry SQL, values,
  // or connection details.
  console.error('Request failed (details hidden)')
  res.status(STATUS.internal_error).json(errorBody('internal_error'))
}
