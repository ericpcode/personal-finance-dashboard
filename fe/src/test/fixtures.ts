import type {
  MonthlySummary,
  NetWorth,
  NetWorthHistory,
  SpendingByCategory,
} from '@/api/schemas.ts'

/** Clearly fake values, shaped like GET /api/net-worth. */
export const netWorthFixture: NetWorth = {
  cash: '1000.00',
  investments: '2500.00',
  investments_liquid: '1500.00',
  investments_retirement: '800.00',
  investments_other: '200.00',
  liquid_assets: '2500.00',
  total_assets: '3500.00',
  credit_debt: '-400.00',
  credit_card_owed: '250.00',
  loan_owed: '150.00',
  net_worth: '3100.00',
  liquid: '600.00',
  as_of: '2026-06-15',
  credit_card_as_of: '2026-06-14',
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
      owed: null,
      next_due_date: null,
      days_until_due: null,
    },
    {
      id: 'test-card-1',
      name: 'Test Card',
      institution: 'Test Card Co',
      type: 'credit',
      last4: '1111',
      balance: '-250.00',
      as_of: '2026-06-14',
      holdings_value: null,
      bucket: 'credit_debt',
      stale: true,
      owed: '250.00',
      next_due_date: '2026-06-18',
      days_until_due: 3,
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

/** A history of `count` consecutive days ending 2026-06-15. Fake values. */
export function historyFixture(count: number): NetWorthHistory {
  const end = Date.UTC(2026, 5, 15)
  const points = Array.from({ length: count }, (_, i) => {
    const back = count - 1 - i
    const d = new Date(end - back * 86_400_000)
    const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
    return {
      date,
      cash: '1000.00',
      investments: '2500.00',
      investments_liquid: '1500.00',
      investments_retirement: '800.00',
      investments_other: '200.00',
      liquid_assets: '2500.00',
      total_assets: '3500.00',
      credit_debt: '-400.00',
      credit_card_owed: '250.00',
      loan_owed: '150.00',
      net_worth: '3100.00',
      liquid: '600.00',
    }
  })
  return {
    from: points[0]?.date ?? '2026-06-15',
    to: '2026-06-15',
    points,
  }
}

/** Monthly summary for 2026-01 to 2026-06 (spending is negative, as the API sends it). */
export const summaryFixture: MonthlySummary = {
  from: '2026-01',
  to: '2026-06',
  months: [
    { month: '2026-01', income: '0.00', expenses: '0.00', net: '0.00' },
    { month: '2026-02', income: '0.00', expenses: '0.00', net: '0.00' },
    {
      month: '2026-03',
      income: '2000.00',
      expenses: '-1500.00',
      net: '500.00',
    },
    {
      month: '2026-04',
      income: '2000.00',
      expenses: '-1600.00',
      net: '400.00',
    },
    {
      month: '2026-05',
      income: '2000.00',
      expenses: '-1200.00',
      net: '800.00',
    },
    {
      month: '2026-06',
      income: '2500.00',
      expenses: '-1750.50',
      net: '749.50',
    },
  ],
}

export function categoryRow(
  name: string,
  amount: string,
  transactions = 1,
  id: string | null = `test-cat-${name.toLowerCase()}`,
) {
  return {
    category_id: id,
    name,
    parent_id: null,
    parent_name: null,
    transactions,
    amount,
  }
}

export const spendingFixture: SpendingByCategory = {
  from: '2026-06-01',
  to: '2026-06-30',
  level: 'top',
  total: '-1750.50',
  categories: [
    categoryRow('Housing', '-1000.00'),
    categoryRow('Groceries', '-500.50', 4),
    categoryRow('Uncategorized', '-250.00', 2, null),
  ],
}
