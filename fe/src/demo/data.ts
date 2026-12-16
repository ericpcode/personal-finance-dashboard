/**
 * Demo data: obviously fake, round-ish numbers served through the same
 * ApiClient interface as the real API, with no network calls. Every response
 * is checked against the real Zod schemas in demo.test.ts, so it cannot drift
 * from the API.
 *
 * The amounts below are authoring constants for fake data (whole dollars,
 * turned into "123.00" strings by money()). This is not app logic: the real
 * UI never computes with money.
 */
import type { ApiClient, TransactionFilters } from '@/api/types.ts'
import { addDays, addMonths, dateInZone, monthInZone } from '@/lib/time.ts'
import type {
  AccountsResponse,
  Holdings,
  MonthlySummary,
  NetWorth,
  NetWorthHistory,
  SpendingByCategory,
  TransactionsPage,
} from '@/api/schemas.ts'

const money = (dollars: number): string => `${dollars}.00`
const pad = (n: number): string => String(n).padStart(2, '0')

// Dates and months use the same APP_TIMEZONE helpers as the real app, so demo
// mode and real mode agree on which month it is.
// Fake accounts. Whole dollars; the buckets below add up by construction.
const ACCOUNTS = [
  {
    id: 'demo-checking',
    name: 'Demo Checking',
    type: 'checking',
    institution: 'Example Bank',
    last4: '1111',
    balance: 4500,
    bucket: 'cash',
  },
  {
    id: 'demo-savings',
    name: 'Demo Savings',
    type: 'savings',
    institution: 'Example Bank',
    last4: '2222',
    balance: 8000,
    bucket: 'cash',
  },
  {
    id: 'demo-brokerage',
    name: 'Demo Brokerage',
    type: 'brokerage',
    institution: 'Sample Brokerage',
    last4: '3333',
    balance: 30000,
    bucket: 'investments',
  },
  {
    id: 'demo-retirement',
    name: 'Demo Retirement',
    type: 'retirement',
    institution: 'Sample Brokerage',
    last4: '4444',
    balance: 18000,
    bucket: 'investments',
  },
  {
    id: 'demo-card',
    name: 'Demo Credit Card',
    type: 'credit',
    institution: 'Example Card Co',
    last4: '5555',
    balance: -1250,
    bucket: 'credit_debt',
  },
  {
    id: 'demo-loan',
    name: 'Demo Car Loan',
    type: 'loan',
    institution: 'Example Lender',
    last4: '6666',
    balance: -3000,
    bucket: 'credit_debt',
  },
] as const

// cash 12500, investments 48000, credit_debt -4250.
const END = { cash: 12500, investments: 48000, debt: -4250 }
// A year of daily history, so the 30/90/365-day ranges all have data.
const HISTORY_DAYS = 365

export function createDemoData(now: Date = new Date()) {
  const today = dateInZone(now)
  const thisMonth = monthInZone(now)
  const daysAgo = (days: number) => addDays(today, -days)
  const monthsAgo = (months: number) => addMonths(thisMonth, -months)

  const accounts: AccountsResponse = {
    accounts: ACCOUNTS.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      institution: a.institution,
      last4: a.last4,
      is_active: true,
      balance: money(a.balance),
      balance_as_of: today,
      bucket: a.bucket,
    })),
  }

  const totals = (cash: number, investments: number, debt: number) => ({
    cash: money(cash),
    investments: money(investments),
    total_assets: money(cash + investments),
    credit_debt: money(debt),
    net_worth: money(cash + investments + debt),
    liquid: money(cash + debt),
  })

  const netWorth: NetWorth = {
    ...totals(END.cash, END.investments, END.debt),
    as_of: today,
    accounts: ACCOUNTS.map((a) => ({
      id: a.id,
      name: a.name,
      institution: a.institution,
      type: a.type,
      last4: a.last4,
      balance: money(a.balance),
      as_of: today,
      holdings_value: a.bucket === 'investments' ? money(a.balance) : null,
      bucket: a.bucket,
      stale: false,
    })),
  }

  // Deterministic, gently wavy growth ending exactly at END (back = 0), in
  // round tens of dollars. Fake data: no randomness, so tests are stable.
  const tens = (n: number) => Math.round(n / 10) * 10
  const history: NetWorthHistory = {
    from: daysAgo(HISTORY_DAYS - 1),
    to: today,
    points: Array.from({ length: HISTORY_DAYS }, (_, i) => {
      const back = HISTORY_DAYS - 1 - i
      return {
        date: daysAgo(back),
        ...totals(
          END.cash - tens(back * 8 + 300 * Math.sin(back / 5)),
          END.investments - tens(back * 27 + 700 * Math.sin(back / 11)),
          END.debt + (back % 30) * 25 + back * 3,
        ),
      }
    }),
  }

  // Twelve months ending this month. This month's spending matches the
  // category breakdown below, and the months vary a little.
  const INCOME = [
    4000, 4000, 4000, 4500, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000,
  ]
  const SPENT = [
    2950, 3100, 2870, 3300, 3050, 2900, 3450, 3150, 3000, 3250, 2980, 2760,
  ]
  const summary: MonthlySummary = {
    from: monthsAgo(11),
    to: thisMonth,
    months: INCOME.map((income, i) => ({
      month: monthsAgo(11 - i),
      income: money(income),
      expenses: money(-SPENT[i]),
      net: money(income - SPENT[i]),
    })),
  }

  const spendingFor = (level: 'top' | 'detailed'): SpendingByCategory => ({
    from: `${thisMonth}-01`,
    to: today,
    level,
    total: money(-2760),
    categories: [
      { name: 'Housing', count: 1, amount: -1500 },
      { name: 'Groceries', count: 9, amount: -520 },
      { name: 'Dining', count: 7, amount: -310 },
      { name: 'Utilities', count: 3, amount: -210 },
      { name: 'Transport', count: 5, amount: -180 },
      { name: 'Uncategorized', count: 2, amount: -40 },
    ].map(({ name, count, amount }) => ({
      category_id:
        name === 'Uncategorized' ? null : `demo-cat-${name.toLowerCase()}`,
      name,
      parent_id: null,
      parent_name: null,
      transactions: count,
      amount: money(amount),
    })),
  })

  const transactions: TransactionsPage['items'] = (
    [
      ['DEMO PAYROLL', 'income', 4000, 'Income', 'demo-checking'],
      ['DEMO LANDLORD', 'expense', -1500, 'Housing', 'demo-checking'],
      ['DEMO GROCERY STORE', 'expense', -85, 'Groceries', 'demo-card'],
      ['DEMO COFFEE SHOP', 'expense', -10, 'Dining', 'demo-card'],
      ['DEMO ELECTRIC CO', 'expense', -90, 'Utilities', 'demo-checking'],
      ['DEMO TRANSIT PASS', 'expense', -60, 'Transport', 'demo-card'],
      ['DEMO RESTAURANT', 'expense', -45, 'Dining', 'demo-card'],
      ['TRANSFER TO SAVINGS', 'transfer', -500, null, 'demo-checking'],
      ['TRANSFER FROM CHECKING', 'transfer', 500, null, 'demo-savings'],
      ['DEMO ONLINE STORE', 'expense', -40, null, 'demo-card'],
      ['DEMO GROCERY STORE', 'expense', -70, 'Groceries', 'demo-card'],
      ['DEMO REFUND', 'expense', 25, 'Groceries', 'demo-card'],
    ] as const
  ).map(([description, flow, amount, category, accountId], i) => ({
    id: `demo-txn-${pad(i + 1)}`,
    date: daysAgo(i),
    amount: money(amount),
    description,
    merchant: null,
    account_id: accountId,
    account_name:
      ACCOUNTS.find((a) => a.id === accountId)?.name ?? 'Demo Account',
    category_id: category ? `demo-cat-${category.toLowerCase()}` : null,
    category_name: category,
    category_source: category ? 'rule' : null,
    flow_type: flow,
    pending: i === 0,
  }))

  const position = (
    symbol: string,
    name: string,
    quantity: number,
    price: number,
  ) => ({
    symbol,
    security_name: name,
    security_type: 'equity',
    quantity: `${quantity}.00000000`,
    price: `${price}.00000000`,
    market_value: money(quantity * price),
    cost_basis: null,
  })

  const holdings: Holdings = {
    total_market_value: money(48000),
    accounts: [
      {
        account_id: 'demo-brokerage',
        account_name: 'Demo Brokerage',
        institution: 'Sample Brokerage',
        account_type: 'brokerage',
        as_of: today,
        total_market_value: money(30000),
        unpriced: 0,
        positions: [
          position('DEMOA', 'Demo Corp A', 100, 150),
          position('DEMOB', 'Demo Corp B', 200, 50),
          position('DEMOC', 'Demo Corp C', 50, 100),
        ],
      },
      {
        account_id: 'demo-retirement',
        account_name: 'Demo Retirement',
        institution: 'Sample Brokerage',
        account_type: 'retirement',
        as_of: today,
        total_market_value: money(18000),
        unpriced: 0,
        positions: [
          position('DEMOF', 'Demo Fund F', 120, 100),
          position('DEMOG', 'Demo Fund G', 60, 100),
        ],
      },
    ],
  }

  return {
    accounts,
    netWorth,
    history,
    summary,
    spendingFor,
    transactions,
    holdings,
  }
}

/** An ApiClient backed by fake data. Makes no network requests. */
export function createDemoClient(now?: Date): ApiClient {
  const data = createDemoData(now)
  return {
    getAccounts: async () => data.accounts,
    getNetWorth: async () => data.netWorth,
    getNetWorthHistory: async (o) => ({
      ...data.history,
      from: o?.from ?? data.history.from,
      to: o?.to ?? data.history.to,
      // ISO dates compare correctly as strings.
      points: data.history.points.filter(
        (p) => p.date >= (o?.from ?? '') && p.date <= (o?.to ?? '9999-12-31'),
      ),
    }),
    getMonthlySummary: async (o) => ({
      ...data.summary,
      from: o?.from ?? data.summary.from,
      to: o?.to ?? data.summary.to,
      months: data.summary.months.filter(
        (m) => m.month >= (o?.from ?? '') && m.month <= (o?.to ?? '9999-12'),
      ),
    }),
    getSpendingByCategory: async (o) => data.spendingFor(o?.level ?? 'top'),
    getTransactions: async (f: TransactionFilters = {}) => {
      const matching = data.transactions.filter(
        (t) =>
          (!f.flowType || t.flow_type === f.flowType) &&
          (!f.accountId || t.account_id === f.accountId),
      )
      const limit = f.limit ?? 50
      // The cursor is the id of the last item already returned.
      const start = f.cursor
        ? matching.findIndex((t) => t.id === f.cursor) + 1
        : 0
      const items = matching.slice(start, start + limit)
      const end = start + items.length
      return {
        items,
        next_cursor: end < matching.length ? (items.at(-1)?.id ?? null) : null,
      }
    },
    getHoldings: async () => data.holdings,
  }
}
