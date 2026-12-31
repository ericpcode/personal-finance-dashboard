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
import { ApiError } from '@/api/errors.ts'
import type {
  ApiClient,
  TransactionFilters,
  TransactionSort,
} from '@/api/types.ts'
import {
  addDays,
  addMonths,
  dateInZone,
  lastDayOfMonth,
  monthInZone,
} from '@/lib/time.ts'
import type {
  AccountsResponse,
  Cash,
  CategoriesResponse,
  Holdings,
  MonthlySummary,
  NetWorth,
  NetWorthHistory,
  SpendingByCategory,
  TransactionSummary,
  TransactionsPage,
} from '@/api/schemas.ts'

const money = (dollars: number): string => `${dollars}.00`

// Dates and months use the same APP_TIMEZONE helpers as the real app, so demo
// mode and real mode agree on which month it is.

// Fake accounts. Whole dollars; the buckets below add up by construction.
// bankName is what the bank calls the account; nickname (some accounts) is the
// owner's own name for it. The API's display name is the nickname if set.
const ACCOUNTS = [
  {
    id: 'demo-checking',
    // The bank already put the last four digits in the name.
    bankName: 'Demo Checking **1111',
    type: 'checking',
    institution: 'Example Bank',
    last4: '1111',
    balance: 4500,
    bucket: 'cash',
  },
  {
    id: 'demo-savings',
    bankName: 'Demo Savings',
    type: 'savings',
    institution: 'Example Bank',
    last4: '2222',
    balance: 8000,
    bucket: 'cash',
  },
  {
    id: 'demo-brokerage',
    // Starts with the institution, so the label leaves the institution off.
    bankName: 'Sample Brokerage Individual',
    type: 'brokerage',
    institution: 'Sample Brokerage',
    last4: '3333',
    // Includes some cash that is not in the holdings (see the holdings below).
    balance: 25000,
    bucket: 'investments',
  },
  {
    id: 'demo-retirement',
    bankName: 'Demo Retirement',
    type: 'retirement',
    institution: 'Sample Brokerage',
    last4: '4444',
    balance: 18000,
    bucket: 'investments',
  },
  {
    id: 'demo-crypto',
    bankName: 'Demo Crypto Wallet',
    type: 'crypto',
    institution: 'Sample Exchange',
    last4: '7777',
    balance: 5000,
    bucket: 'investments',
  },
  {
    // A health savings account: "other investments", so the allocation donut
    // has all four slices.
    id: 'demo-hsa',
    bankName: 'Demo Health Savings',
    type: 'investment_other',
    institution: 'Sample Benefits',
    last4: '9999',
    balance: 3000,
    bucket: 'investments',
  },
  {
    id: 'demo-card',
    // A vague bank name, cleared up by an owner-chosen nickname.
    bankName: 'CREDIT CARD',
    nickname: 'Example Card',
    type: 'credit',
    institution: 'Example Card Co',
    last4: '5555',
    balance: -750,
    bucket: 'credit_debt',
  },
  {
    // A second card with no payment due day set, so the card shows both cases.
    id: 'demo-card-2',
    bankName: 'Demo Rewards Card',
    type: 'credit',
    institution: 'Sample Credit Union',
    last4: '8888',
    balance: -500,
    bucket: 'credit_debt',
  },
  {
    id: 'demo-loan',
    // A vague bank name with no nickname: the institution is what helps here.
    bankName: 'LOAN',
    type: 'loan',
    institution: 'Example Lender',
    last4: '6666',
    balance: -3000,
    bucket: 'credit_debt',
  },
] as const

/** The display name, as the API returns it: the nickname if set, else the bank's. */
const displayName = (a: (typeof ACCOUNTS)[number]): string =>
  'nickname' in a ? a.nickname : a.bankName
// What each investment account's positions add up to (the API computes this;
// here it is written out). Brokerage and crypto balances are a little higher:
// they include cash that is not part of the holdings.
const DEMO_HOLDINGS_VALUE: Record<string, string> = {
  'demo-brokerage': '23000.00',
  'demo-retirement': '18000.00',
  'demo-crypto': '4953.70',
}
const accountById = (id: string) => ACCOUNTS.find((a) => a.id === id)

// Fake categories, in the order the real /api/categories returns them: each
// top-level category (by name) followed by its children.
const CATEGORIES = [
  { id: 'demo-cat-food', name: 'Food and Drink', parent: null },
  { id: 'demo-cat-dining', name: 'Dining', parent: 'demo-cat-food' },
  { id: 'demo-cat-groceries', name: 'Groceries', parent: 'demo-cat-food' },
  { id: 'demo-cat-housing', name: 'Housing', parent: null },
  { id: 'demo-cat-rent', name: 'Rent', parent: 'demo-cat-housing' },
  { id: 'demo-cat-utilities', name: 'Utilities', parent: 'demo-cat-housing' },
  { id: 'demo-cat-income', name: 'Income', parent: null },
  { id: 'demo-cat-paycheck', name: 'Paycheck', parent: 'demo-cat-income' },
  { id: 'demo-cat-shopping', name: 'Shopping', parent: null },
  { id: 'demo-cat-transport', name: 'Transport', parent: null },
] as const

const categoryName = (id: string | null) =>
  CATEGORIES.find((c) => c.id === id)?.name ?? null
const parentOf = (id: string) =>
  CATEGORIES.find((c) => c.id === id)?.parent ?? null

// About 150 fake transactions: this many days back from today.
const TRANSACTION_DAYS = 140
const LONG_DESCRIPTION =
  'DEMO VERY LONG MERCHANT DESCRIPTION WITH STORE NUMBER 000123 AND REFERENCE ' +
  'CODE ABCDEF123456 ONLINE PURCHASE ORDER 987654 FREE SHIPPING EXAMPLE ONLY'

// cash 12500, investments 51000 (30000 liquid: brokerage and crypto, 18000
// retirement, 3000 other: the health savings account), credit_debt -4250 (two
// cards 750 + 500, a loan 3000).
const END = { cash: 12500, investments: 51000, debt: -4250 }
// Shares of the investments (18000 and 3000 of 51000), so the parts add up.
const RETIREMENT_SHARE = { num: 6, den: 17 }
const OTHER_SHARE = { num: 1, den: 17 }
// Days from "today" until the demo card's payment is due (the other card has
// no due day set). Relative to the demo's own today, so it never goes stale.
const DEMO_DUE_IN_DAYS: Record<string, number> = { 'demo-card': 4 }
// The loan's share of the debt (3000 of 4250), so card + loan is the total.
const LOAN_SHARE_NUMERATOR = 12
const LOAN_SHARE_DENOMINATOR = 17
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
      name: displayName(a),
      bank_name: a.bankName,
      type: a.type,
      institution: a.institution,
      last4: a.last4,
      is_active: true,
      balance: money(a.balance),
      balance_as_of: today,
      bucket: a.bucket,
    })),
  }

  // Retirement and other are round amounts, and liquid is what is left of the
  // total, so the three parts add up to exactly the investments.
  const tens = (n: number) => Math.round(n / 10) * 10
  const totals = (cash: number, investments: number, debt: number) => {
    const retirement = tens(
      (investments * RETIREMENT_SHARE.num) / RETIREMENT_SHARE.den,
    )
    const other = tens((investments * OTHER_SHARE.num) / OTHER_SHARE.den)
    const liquidInvestments = investments - retirement - other
    // Debt is negative; the card and loan owed are positive and add up to it.
    const owed = -debt
    const loanOwed =
      Math.round((owed * LOAN_SHARE_NUMERATOR) / LOAN_SHARE_DENOMINATOR / 10) *
      10
    const cardOwed = owed - loanOwed
    return {
      cash: money(cash),
      investments: money(investments),
      investments_liquid: money(liquidInvestments),
      investments_retirement: money(retirement),
      investments_other: money(other),
      liquid_assets: money(cash + liquidInvestments),
      total_assets: money(cash + investments),
      credit_debt: money(debt),
      credit_card_owed: money(cardOwed),
      loan_owed: money(loanOwed),
      net_worth: money(cash + investments + debt),
      liquid: money(cash + debt),
    }
  }

  const netWorth: NetWorth = {
    ...totals(END.cash, END.investments, END.debt),
    as_of: today,
    credit_card_as_of: today,
    accounts: ACCOUNTS.map((a) => ({
      id: a.id,
      name: displayName(a),
      institution: a.institution,
      type: a.type,
      last4: a.last4,
      balance: money(a.balance),
      as_of: today,
      holdings_value:
        a.id in DEMO_HOLDINGS_VALUE ? DEMO_HOLDINGS_VALUE[a.id] : null,
      bucket: a.bucket,
      stale: false,
      owed: a.bucket === 'credit_debt' ? money(-a.balance) : null,
      next_due_date:
        a.id in DEMO_DUE_IN_DAYS
          ? addDays(today, DEMO_DUE_IN_DAYS[a.id] ?? 0)
          : null,
      days_until_due: a.id in DEMO_DUE_IN_DAYS ? DEMO_DUE_IN_DAYS[a.id] : null,
    })),
  }

  // Deterministic, gently wavy growth ending exactly at END (back = 0), in
  // round tens of dollars. Fake data: no randomness, so tests are stable.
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

  // Spending by category for each of the twelve months, in whole dollars
  // (authoring constants for fake data; the real UI never adds money). Every
  // month adds up to that month's SPENT figure, which a test checks in cents.
  // This month is a fixed table; earlier months share fixed rows and split the
  // rest across groceries, dining, and shopping. One month has a category
  // whose refunds exceeded its spending, to show it is left out.
  type Leaf = { id: string | null; count: number; spend: number }
  const NET_REFUND_MONTH = 6
  const leavesFor = (index: number): Leaf[] => {
    if (index === 11) {
      return [
        { id: 'demo-cat-rent', count: 1, spend: 1500 },
        { id: 'demo-cat-groceries', count: 9, spend: 520 },
        { id: 'demo-cat-dining', count: 7, spend: 310 },
        { id: 'demo-cat-utilities', count: 3, spend: 210 },
        { id: 'demo-cat-transport', count: 5, spend: 180 },
        { id: null, count: 2, spend: 40 },
      ]
    }
    const transport = index === NET_REFUND_MONTH ? -25 : 180
    const rest = SPENT[index] - (1500 + 210 + 40 + transport)
    const groceries = Math.floor(rest * 0.5)
    const dining = Math.floor(rest * 0.3)
    return [
      { id: 'demo-cat-rent', count: 1, spend: 1500 },
      { id: 'demo-cat-groceries', count: 8, spend: groceries },
      { id: 'demo-cat-dining', count: 6, spend: dining },
      { id: 'demo-cat-shopping', count: 4, spend: rest - groceries - dining },
      { id: 'demo-cat-utilities', count: 3, spend: 210 },
      { id: 'demo-cat-transport', count: 3, spend: transport },
      { id: null, count: 2, spend: 40 },
    ]
  }

  // A month, or a date range (answered in whole months: any month it touches
  // counts in full, which is fine for fake data).
  const spendingFor = (
    request: { month?: string; from?: string; to?: string },
    level: 'top' | 'detailed',
  ): SpendingByCategory => {
    const month = request.month ?? thisMonth
    const range =
      request.from && request.to
        ? { from: request.from, to: request.to }
        : {
            from: `${month}-01`,
            to: month === thisMonth ? today : lastDayOfMonth(month),
          }
    const [first, last] = [range.from.slice(0, 7), range.to.slice(0, 7)]
    const leaves = INCOME.flatMap((_, i) => {
      const m = monthsAgo(11 - i)
      return m >= first && m <= last ? leavesFor(i) : []
    })
    // Group by the top-level category for the rolled-up level.
    const groups = new Map<string, Leaf & { key: string | null }>()
    for (const leaf of leaves) {
      const key =
        level === 'top' && leaf.id ? (parentOf(leaf.id) ?? leaf.id) : leaf.id
      const group = groups.get(String(key))
      if (group) {
        group.count += leaf.count
        group.spend += leaf.spend
      } else {
        groups.set(String(key), { ...leaf, key })
      }
    }
    // Biggest spending first, like the API (net refunds sort last).
    const rows = [...groups.values()].sort((a, b) => b.spend - a.spend)
    return {
      from: range.from,
      to: range.to,
      level,
      total: money(-rows.reduce((sum, r) => sum + r.spend, 0)),
      categories: rows.map((r) => {
        const parent = r.key && level === 'detailed' ? parentOf(r.key) : null
        return {
          category_id: r.key,
          name: r.key ? (categoryName(r.key) ?? 'Unknown') : 'Uncategorized',
          parent_id: parent,
          parent_name: categoryName(parent),
          transactions: r.count,
          amount: money(-r.spend),
        }
      }),
    }
  }

  const categories: CategoriesResponse = {
    categories: CATEGORIES.map((c) => ({
      id: c.id,
      name: c.name,
      parent_id: c.parent,
    })),
  }

  // Generated oldest to newest so ids rise with time; then reversed into the
  // API's order (date descending, then id descending). Deterministic.
  type TxnSeed = {
    description: string
    flow: 'income' | 'expense' | 'transfer'
    amount: number
    category: string | null
    account: string
    pending?: boolean
  }
  const GROCERIES = [-62, -85, -48, -110, -73]
  const DINING = [-14, -32, -9, -58, -21]
  const seeds: { back: number; seed: TxnSeed }[] = []
  const add = (back: number, seed: TxnSeed) => seeds.push({ back, seed })
  for (let back = TRANSACTION_DAYS - 1; back >= 0; back--) {
    if (back % 14 === 6) {
      add(back, {
        description: 'DEMO PAYROLL',
        flow: 'income',
        amount: 2000,
        category: 'demo-cat-paycheck',
        account: 'demo-checking',
      })
    }
    if (back % 30 === 3) {
      add(back, {
        description: 'DEMO LANDLORD',
        flow: 'expense',
        amount: -1500,
        category: 'demo-cat-rent',
        account: 'demo-checking',
      })
    }
    if (back % 30 === 10) {
      add(back, {
        description: 'DEMO ELECTRIC CO',
        flow: 'expense',
        amount: -90,
        category: 'demo-cat-utilities',
        account: 'demo-checking',
      })
    }
    if (back % 30 === 15) {
      // A card payment: both legs are transfers, so neither is spending.
      add(back, {
        description: 'DEMO CARD PAYMENT',
        flow: 'transfer',
        amount: -400,
        category: null,
        account: 'demo-checking',
      })
      add(back, {
        description: 'DEMO PAYMENT RECEIVED',
        flow: 'transfer',
        amount: 400,
        category: null,
        account: 'demo-card',
      })
    }
    if (back % 45 === 20) {
      add(back, {
        description: 'TRANSFER TO SAVINGS',
        flow: 'transfer',
        amount: -500,
        category: null,
        account: 'demo-checking',
      })
      add(back, {
        description: 'TRANSFER FROM CHECKING',
        flow: 'transfer',
        amount: 500,
        category: null,
        account: 'demo-savings',
      })
    }
    if (back % 3 === 0) {
      add(back, {
        description: 'DEMO GROCERY STORE',
        flow: 'expense',
        amount: GROCERIES[(back / 3) % 5],
        category: 'demo-cat-groceries',
        account: 'demo-card',
      })
    }
    if (back % 4 === 1) {
      add(back, {
        description: 'DEMO RESTAURANT',
        flow: 'expense',
        amount: DINING[back % 5],
        category: 'demo-cat-dining',
        account: 'demo-card',
      })
    }
    if (back % 9 === 2) {
      add(back, {
        description: 'DEMO TRANSIT PASS',
        flow: 'expense',
        amount: -60,
        category: 'demo-cat-transport',
        account: 'demo-card',
      })
    }
    if (back % 13 === 4) {
      // No category.
      add(back, {
        description: 'DEMO ONLINE STORE',
        flow: 'expense',
        amount: -35,
        category: null,
        account: 'demo-card',
      })
    }
    if (back % 29 === 7) {
      add(back, {
        description: 'DEMO MISC DEPOSIT',
        flow: 'income',
        amount: 120,
        category: null,
        account: 'demo-checking',
      })
    }
    if (back % 41 === 5) {
      // A refund: a positive expense.
      add(back, {
        description: 'DEMO GROCERY REFUND',
        flow: 'expense',
        amount: 25,
        category: 'demo-cat-groceries',
        account: 'demo-card',
      })
    }
    if (back === 100) {
      add(back, {
        description: LONG_DESCRIPTION,
        flow: 'expense',
        amount: -75,
        category: 'demo-cat-shopping',
        account: 'demo-card',
      })
    }
    if (back === 0) {
      add(back, {
        description: 'DEMO COFFEE SHOP',
        flow: 'expense',
        amount: -6,
        category: 'demo-cat-dining',
        account: 'demo-card',
        pending: true,
      })
    }
  }
  const transactions: TransactionsPage['items'] = seeds
    .map(({ back, seed }, i) => ({
      id: `demo-txn-${String(i + 1).padStart(4, '0')}`,
      date: daysAgo(back),
      amount: money(seed.amount),
      description: seed.description,
      merchant: null,
      account_id: seed.account,
      account_name: displayName(accountById(seed.account)!),
      account_institution: accountById(seed.account)!.institution,
      account_last4: accountById(seed.account)!.last4,
      category_id: seed.category,
      category_name: categoryName(seed.category),
      category_source: seed.category ? ('rule' as const) : null,
      flow_type: seed.flow,
      pending: seed.pending ?? false,
    }))
    .reverse()
  // Whole-dollar authoring amounts by transaction id, for the demo summary.
  const dollarsById = new Map(
    seeds.map(({ seed }, i) => [
      `demo-txn-${String(i + 1).padStart(4, '0')}`,
      seed.amount,
    ]),
  )

  // Fake positions, written as the API sends them: strings, quantities and
  // prices with 8 decimals, market value with 2.
  const position = (
    symbol: string,
    name: string | null,
    type: string | null,
    quantity: string,
    price: string | null,
    marketValue: string | null,
    priceAsOf: string | null = null,
  ) => ({
    symbol,
    security_name: name,
    security_type: type,
    quantity,
    price,
    market_value: marketValue,
    cost_basis: null,
    price_as_of: priceAsOf,
  })

  // Fake times, relative to the demo's own now (whole minutes, ISO UTC like
  // the API): every account was "synced" two hours ago; only the demo coins
  // carry price times, a few minutes apart, so the crypto group shows
  // "Prices as of" and a time per row, and the others show "Last synced".
  const minutesAgo = (minutes: number) =>
    new Date(
      Math.floor(now.getTime() / 60_000) * 60_000 - minutes * 60_000,
    ).toISOString()
  const syncedAt = minutesAgo(120)
  const btcPriceAt = minutesAgo(15)
  const ethPriceAt = minutesAgo(20)

  // The Cash tab: the same cash accounts and total as netWorth, and the cards
  // that owe something in due-date order (no due day last). The running
  // amounts are whole-dollar authoring arithmetic, like the totals above.
  const firstDate = (accountId: string): string | null =>
    transactions
      .filter((t) => t.account_id === accountId && !t.pending)
      .reduce<string | null>(
        (min, t) => (min === null || t.date < min ? t.date : min),
        null,
      )
  const owingCards = ACCOUNTS.filter(
    (a) => a.type === 'credit' && a.balance < 0,
  ).sort(
    (a, b) =>
      (DEMO_DUE_IN_DAYS[a.id] ?? Number.MAX_SAFE_INTEGER) -
      (DEMO_DUE_IN_DAYS[b.id] ?? Number.MAX_SAFE_INTEGER),
  )
  let cashLeft = END.cash
  const bills: Cash['bills'] = owingCards.map((a) => {
    cashLeft += a.balance
    const days = DEMO_DUE_IN_DAYS[a.id]
    return {
      id: a.id,
      name: displayName(a),
      institution: a.institution,
      last4: a.last4,
      owed: money(-a.balance),
      next_due_date: days === undefined ? null : addDays(today, days),
      days_until_due: days ?? null,
      cash_after: money(cashLeft),
    }
  })
  const cash: Cash = {
    as_of: today,
    cash: netWorth.cash,
    accounts: ACCOUNTS.filter((a) => a.bucket === 'cash').map((a) => ({
      id: a.id,
      name: displayName(a),
      institution: a.institution,
      type: a.type,
      last4: a.last4,
      balance: money(a.balance),
      as_of: today,
      stale: false,
      first_transaction_date: firstDate(a.id),
    })),
    cards_owed_total: money(END.cash - cashLeft),
    cash_after_cards: money(cashLeft),
    bills,
  }

  const holdings: Holdings = {
    total_market_value: '45953.70',
    accounts: [
      {
        account_id: 'demo-brokerage',
        account_name: displayName(accountById('demo-brokerage')!),
        institution: 'Sample Brokerage',
        account_type: 'brokerage',
        as_of: today,
        synced_at: syncedAt,
        prices_as_of: null,
        total_market_value: DEMO_HOLDINGS_VALUE['demo-brokerage'],
        unpriced: 1,
        positions: [
          position(
            'DEMOA',
            'Demo Corp A',
            'equity',
            '100.00000000',
            '100.00000000',
            '10000.00',
          ),
          position(
            'DEMOB',
            'Demo Corp B',
            'equity',
            '100.00000000',
            '50.00000000',
            '5000.00',
          ),
          position(
            'DEMOC',
            'Demo Corp C',
            'equity',
            '40.00000000',
            '100.00000000',
            '4000.00',
          ),
          position(
            'DEMOE',
            'Demo Index ETF',
            'etf',
            '50.00000000',
            '80.00000000',
            '4000.00',
          ),
          // No price from the data source: shown with dashes, left out of totals.
          position(
            'DEMOX',
            'Demo Thinly Traded Corp',
            'equity',
            '12.00000000',
            null,
            null,
          ),
        ],
      },
      {
        account_id: 'demo-retirement',
        account_name: displayName(accountById('demo-retirement')!),
        institution: 'Sample Brokerage',
        account_type: 'retirement',
        as_of: today,
        synced_at: syncedAt,
        prices_as_of: null,
        total_market_value: DEMO_HOLDINGS_VALUE['demo-retirement'],
        unpriced: 0,
        positions: [
          position(
            'DEMOF',
            'Demo Fund F',
            'mutual fund',
            '120.00000000',
            '100.00000000',
            '12000.00',
          ),
          position(
            'DEMOG',
            'Demo Fund G',
            'mutual fund',
            '60.00000000',
            '100.00000000',
            '6000.00',
          ),
        ],
      },
      {
        account_id: 'demo-crypto',
        account_name: displayName(accountById('demo-crypto')!),
        institution: 'Sample Exchange',
        account_type: 'crypto',
        as_of: today,
        synced_at: syncedAt,
        // The oldest of the coins' price times, as the API reports it.
        prices_as_of: ethPriceAt,
        total_market_value: DEMO_HOLDINGS_VALUE['demo-crypto'],
        unpriced: 0,
        positions: [
          position(
            'DEMOBTC',
            'Demo Coin',
            'cryptocurrency',
            '0.12345678',
            '30000.00000000',
            '3703.70',
            btcPriceAt,
          ),
          position(
            'DEMOETH',
            'Demo Token',
            'cryptocurrency',
            '1.25000000',
            '1000.00000000',
            '1250.00',
            ethPriceAt,
          ),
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
    categories,
    transactions,
    dollarsById,
    holdings,
    cash,
  }
}

/** An ApiClient backed by fake data. Makes no network requests. */
/** Absolute size in BigInt cents, from the money string (never a float). */
function absCents(amount: string): bigint {
  const cents = BigInt(amount.replace('.', ''))
  return cents < 0n ? -cents : cents
}

const compare = (a: string | bigint, b: string | bigint) =>
  a < b ? -1 : a > b ? 1 : 0

/**
 * The API's orders: newest is date desc, then id desc; the amount sorts are
 * by absolute size, with the same date desc, id desc tiebreak.
 */
export function sortTransactions<
  T extends { id: string; date: string; amount: string },
>(rows: readonly T[], sort: TransactionSort): T[] {
  const newest = (a: T, b: T) => compare(b.date, a.date) || compare(b.id, a.id)
  return [...rows].sort((a, b) => {
    if (sort === 'newest') return newest(a, b)
    const size = compare(absCents(a.amount), absCents(b.amount))
    return (sort === 'amount_desc' ? -size : size) || newest(a, b)
  })
}

export function createDemoClient(now?: Date): ApiClient {
  const data = createDemoData(now)
  /** Every demo transaction the filters match, checked like the real API. */
  const matchingTransactions = (f: TransactionFilters) => {
    // Like the real API, a category and "uncategorized" can't be combined.
    if (f.uncategorized && f.categoryId) throw new ApiError('bad_request')
    if (f.from && f.to && f.from > f.to) throw new ApiError('bad_request')
    return data.transactions.filter(
      (t) =>
        (!f.flowType || t.flow_type === f.flowType) &&
        (!f.accountId || t.account_id === f.accountId) &&
        // ISO dates compare correctly as strings.
        (!f.from || t.date >= f.from) &&
        (!f.to || t.date <= f.to) &&
        // A top-level category also matches its children.
        (!f.categoryId ||
          t.category_id === f.categoryId ||
          (t.category_id !== null &&
            parentOf(t.category_id) === f.categoryId)) &&
        // No category, and not a transfer.
        (!f.uncategorized ||
          (t.category_id === null && t.flow_type !== 'transfer')),
    )
  }
  return {
    getAccounts: async () => data.accounts,
    getCategories: async () => data.categories,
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
    getSpendingByCategory: async (o) => {
      // Like the real API, a range needs both ends, and not with a month.
      if (!!o?.from !== !!o?.to || (o?.from && o.month)) {
        throw new ApiError('bad_request')
      }
      if (o?.from && o.to && o.from > o.to) throw new ApiError('bad_request')
      return data.spendingFor(o ?? {}, o?.level ?? 'top')
    },
    getTransactions: async (f: TransactionFilters = {}) => {
      const sort = f.sort ?? 'newest'
      const matching = sortTransactions(matchingTransactions(f), sort)
      const limit = f.limit ?? 50
      // The cursor is "<sort>:<id of the last item already returned>". Like
      // the real API, one from another sort, or naming no row, is refused
      // (never silently restarted from the first page).
      let start = 0
      if (f.cursor) {
        const [cursorSort, id] = f.cursor.split(':')
        const at = matching.findIndex((t) => t.id === id)
        if (cursorSort !== sort || at < 0) throw new ApiError('bad_request')
        start = at + 1
      }
      const items = matching.slice(start, start + limit)
      const end = start + items.length
      const last = items.at(-1)
      return {
        items,
        next_cursor:
          end < matching.length && last ? `${sort}:${last.id}` : null,
      }
    },
    getTransactionSummary: async (f = {}): Promise<TransactionSummary> => {
      // The same rules as the API, summed in whole demo dollars (authoring
      // arithmetic on the fake constants, never on API strings).
      const transferBasis = f.flowType === 'transfer'
      let moneyIn = 0
      let moneyOut = 0
      let count = 0
      let pending = 0
      let transfers = 0
      for (const t of matchingTransactions(f)) {
        if (t.pending) pending++
        else if (t.flow_type === 'transfer' && !transferBasis) transfers++
        else {
          count++
          const dollars = data.dollarsById.get(t.id) ?? 0
          if (dollars > 0) moneyIn += dollars
          else moneyOut -= dollars
        }
      }
      return {
        basis: transferBasis ? 'transfer' : 'income_expense',
        count,
        money_in: money(moneyIn),
        money_out: money(moneyOut),
        net: money(moneyIn - moneyOut),
        excluded_pending: pending,
        excluded_transfers: transfers,
      }
    },
    getHoldings: async () => data.holdings,
    getCash: async () => data.cash,
  }
}
