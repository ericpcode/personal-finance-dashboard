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

function isoDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function daysAgo(now: Date, days: number): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days)
  return isoDay(d)
}

function monthsAgo(now: Date, months: number): string {
  const d = new Date(now.getFullYear(), now.getMonth() - months, 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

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
const HISTORY_DAYS = 30

export function createDemoData(now: Date = new Date()) {
  const today = isoDay(now)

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

  const history: NetWorthHistory = {
    from: daysAgo(now, HISTORY_DAYS - 1),
    to: today,
    points: Array.from({ length: HISTORY_DAYS }, (_, i) => {
      const back = HISTORY_DAYS - 1 - i
      return {
        date: daysAgo(now, back),
        ...totals(
          END.cash - back * 10,
          END.investments - back * 40,
          END.debt + (back % 6) * 25,
        ),
      }
    }),
  }

  const summary: MonthlySummary = {
    from: monthsAgo(now, 11),
    to: monthsAgo(now, 0),
    months: Array.from({ length: 12 }, (_, i) => {
      const spent = 2900 + (i % 4) * 150
      return {
        month: monthsAgo(now, 11 - i),
        income: money(4000),
        expenses: money(-spent),
        net: money(4000 - spent),
      }
    }),
  }

  const spendingFor = (level: 'top' | 'detailed'): SpendingByCategory => ({
    from: `${monthsAgo(now, 0)}-01`,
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
    date: daysAgo(now, i),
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
    getNetWorthHistory: async () => data.history,
    getMonthlySummary: async () => data.summary,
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
