/**
 * Error helpers for the Plaid sync. Nothing here ever returns or prints an
 * error's message, config, or response: SDK errors can carry secrets.
 */

/** An error whose message holds no secrets, safe for the CLI to print. */
export class PlaidSyncError extends Error {}

/** Thrown for our own failures, so the reported code is a fixed string. */
export class LocalSyncError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

export const MUTATION_CODE = 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'

/**
 * Plaid codes meaning a product isn't available for this item right now. The
 * product is skipped and reported, and it isn't a failure.
 */
export const SKIP_PRODUCT_CODES = new Set([
  'PRODUCT_NOT_READY',
  'PRODUCTS_NOT_SUPPORTED',
  'NO_INVESTMENT_ACCOUNTS',
])

/** Codes that mean the item is unusable until the owner intervenes. */
export const ERROR_STATUS_CODES = new Set([
  'INVALID_ACCESS_TOKEN',
  'ITEM_NOT_FOUND',
  'ACCESS_NOT_GRANTED',
  'NO_ACCOUNTS',
  'USER_PERMISSION_REVOKED',
])

/**
 * Investments errors that raise an alert: the owner has to act (grant consent
 * or re-link). The skip codes are not here on purpose: PRODUCTS_NOT_SUPPORTED,
 * NO_INVESTMENT_ACCOUNTS and PRODUCT_NOT_READY are normal for banks without
 * investment accounts, so they are printed but never alert.
 */
export const INVESTMENTS_ALERT_CODES = new Set([
  'ADDITIONAL_CONSENT_REQUIRED',
  ...ERROR_STATUS_CODES,
])

/**
 * Safe code for any thrown value. Reads only body.error_code (shape-checked),
 * never message, config, or response.
 */
export function errorCode(error: unknown): string {
  if (error instanceof LocalSyncError) return error.code
  if (error && typeof error === 'object') {
    const body = (error as { body?: unknown }).body
    if (body && typeof body === 'object') {
      const code = (body as { error_code?: unknown }).error_code
      if (typeof code === 'string' && /^[A-Z_]{1,64}$/.test(code)) return code
    }
    if (typeof (error as { statusCode?: unknown }).statusCode === 'number') {
      return 'UNKNOWN'
    }
  }
  return 'LOCAL_ERROR'
}
