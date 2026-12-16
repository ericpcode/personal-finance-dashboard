import type { NetWorth } from '@/api/schemas.ts'

/** Clearly fake values, shaped like GET /api/net-worth. */
export const netWorthFixture: NetWorth = {
  cash: '1000.00',
  investments: '2500.00',
  total_assets: '3500.00',
  credit_debt: '-400.00',
  net_worth: '3100.00',
  liquid: '600.00',
  as_of: '2026-06-15',
  accounts: [
    {
      id: 'test-account-1',
      name: 'Test Checking',
      institution: 'Test Bank',
      type: 'checking',
      last4: '0000',
      balance: '1000.00',
      as_of: '2026-06-15',
      holdings_value: null,
      bucket: 'cash',
      stale: false,
    },
  ],
}

export const accountsFixture = { accounts: [] }

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
