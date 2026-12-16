import { PlaidClient, PlaidEnvironment } from 'plaid'
import type { PlaidConfig } from '../config/env.js'

/** The slice of the Plaid client that sync needs. Tests pass a fake. */
export type PlaidSyncClient = Pick<
  PlaidClient,
  'accounts' | 'transactions' | 'investments'
>

/** Create the Plaid API client from validated config. */
export function createPlaidClient(config: PlaidConfig): PlaidClient {
  return new PlaidClient({
    clientId: config.clientId,
    secret: config.secret,
    environment:
      config.env === 'production'
        ? PlaidEnvironment.Production
        : PlaidEnvironment.Sandbox,
  })
}
