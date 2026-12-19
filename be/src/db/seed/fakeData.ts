/**
 * Fake data for tests and demo mode. Every name, amount, and id here is made
 * up (ACME LANDLORD, Acme Fake Bank, ...). It never contains real account
 * data and is never meant for the production database.
 *
 * GUARDS: seedFakeData() refuses unless the database name contains "test"
 * (or allowNonTestDatabase is passed), and refuses a database that already
 * has accounts or transactions, so it can't mix fake rows into real data.
 *
 * Dates are fixed (the data covers 2026-04-16 to 2026-06-15) so tests can
 * assert exact values. The expected figures are listed in FAKE.
 */
import { sql } from 'drizzle-orm'
import { centsToMoneyString } from '../../finance/money.js'
import type { Database } from '../client.js'
import {
  accounts,
  balanceSnapshots,
  categories,
  holdings,
  institutions,
  transactions,
} from '../schema.js'

/** A valid UUID for fake row number n (same n, same id, every run). */
/** Fake time the seeded 2026-06-15 holdings were "synced". */
const FAKE_HOLDINGS_SYNCED_AT = new Date('2026-06-15T10:05:00Z')

export function fakeId(kind: string, n: number): string {
  const prefix = { inst: '1', acct: '2', cat: '3', txn: '4', pair: '5' }[kind]
  if (!prefix) throw new Error(`unknown fake id kind: ${kind}`)
  return `00000000-0000-4000-8000-${prefix}${String(n).padStart(11, '0')}`
}

export const FAKE = {
  firstSnapshotDate: '2026-04-16',
  lastSnapshotDate: '2026-06-15',
  /** Account ids. */
  account: {
    checking: fakeId('acct', 1),
    savings: fakeId('acct', 2),
    card: fakeId('acct', 3),
    brokerage: fakeId('acct', 4),
    roth: fakeId('acct', 5),
    loan: fakeId('acct', 6),
    closed: fakeId('acct', 7),
    misc: fakeId('acct', 8),
  },
  category: {
    food: fakeId('cat', 1),
    groceries: fakeId('cat', 2),
    restaurants: fakeId('cat', 3),
    housing: fakeId('cat', 4),
    rent: fakeId('cat', 5),
    income: fakeId('cat', 6),
    paycheck: fakeId('cat', 7),
  },
  /** Net worth on 2026-06-15, from the latest snapshots. */
  netWorthOnLastDay: {
    cash: '15600.00',
    investments: '21610.00',
    // The brokerage account is liquid, the Roth is retirement, none is other.
    investments_liquid: '1610.00',
    investments_retirement: '20000.00',
    investments_other: '0.00',
    liquid_assets: '17210.00',
    total_assets: '37210.00',
    credit_debt: '-12360.00',
    // The fake card owes 360.00 and the fake auto loan 12000.00.
    credit_card_owed: '360.00',
    loan_owed: '12000.00',
    net_worth: '24850.00',
    liquid: '3240.00',
  },
} as const

const LOCAL_DB_NAME = /test/i

export interface SeedOptions {
  /** Allow a database whose name doesn't contain "test". Never for real data. */
  allowNonTestDatabase?: boolean
}

/** Every day from `from` to `to` as YYYY-MM-DD (UTC date math). */
function eachDay(from: string, to: string): string[] {
  const out: string[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= end; t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10))
  }
  return out
}

type TxnSeed = {
  n: number
  account: string
  date: string
  amount: string
  description: string
  merchant?: string
  flow: 'income' | 'expense' | 'transfer'
  category?: string
  pending?: boolean
  pair?: string
}

const T = FAKE.account
const C = FAKE.category

const TRANSACTIONS: TxnSeed[] = [
  {
    n: 1,
    account: T.checking,
    date: '2026-04-30',
    amount: '-10.00',
    description: 'FAKE CAFE',
    flow: 'expense',
    category: C.restaurants,
  },
  // Month edges: the last day of May and the first of June.
  {
    n: 2,
    account: T.checking,
    date: '2026-05-31',
    amount: '-1500.00',
    description: 'ACME LANDLORD',
    merchant: 'Acme Landlord',
    flow: 'expense',
    category: C.rent,
  },
  {
    n: 3,
    account: T.checking,
    date: '2026-06-01',
    amount: '-1500.00',
    description: 'ACME LANDLORD',
    merchant: 'Acme Landlord',
    flow: 'expense',
    category: C.rent,
  },
  {
    n: 4,
    account: T.checking,
    date: '2026-05-15',
    amount: '3000.00',
    description: 'ACME PAYROLL',
    merchant: 'Acme Payroll',
    flow: 'income',
    category: C.paycheck,
  },
  {
    n: 5,
    account: T.checking,
    date: '2026-06-01',
    amount: '3000.00',
    description: 'ACME PAYROLL',
    merchant: 'Acme Payroll',
    flow: 'income',
    category: C.paycheck,
  },
  {
    n: 6,
    account: T.checking,
    date: '2026-05-20',
    amount: '-60.00',
    description: 'FAKE GROCERY MART',
    flow: 'expense',
    category: C.groceries,
  },
  {
    n: 7,
    account: T.checking,
    date: '2026-06-03',
    amount: '-85.40',
    description: 'FAKE GROCERY MART',
    flow: 'expense',
    category: C.groceries,
  },
  {
    n: 8,
    account: T.checking,
    date: '2026-06-04',
    amount: '-12.50',
    description: 'FAKE CAFE',
    flow: 'expense',
    category: C.restaurants,
  },
  // A refund: a positive expense that nets against spending.
  {
    n: 9,
    account: T.checking,
    date: '2026-06-05',
    amount: '20.00',
    description: 'FAKE GROCERY MART REFUND',
    flow: 'expense',
    category: C.groceries,
  },
  // A card payment: both legs are transfers, so neither counts as spending or income.
  {
    n: 10,
    account: T.checking,
    date: '2026-06-08',
    amount: '-400.00',
    description: 'FAKE CARD PAYMENT',
    flow: 'transfer',
    pair: fakeId('pair', 1),
  },
  {
    n: 11,
    account: T.card,
    date: '2026-06-08',
    amount: '400.00',
    description: 'FAKE PAYMENT RECEIVED',
    flow: 'transfer',
    pair: fakeId('pair', 1),
  },
  // Pending: shown in the list, never in totals.
  {
    n: 12,
    account: T.checking,
    date: '2026-06-10',
    amount: '-9.99',
    description: 'FAKE CAFE PENDING',
    flow: 'expense',
    category: C.restaurants,
    pending: true,
  },
  // No category.
  {
    n: 13,
    account: T.card,
    date: '2026-06-12',
    amount: '-30.00',
    description: 'FAKE UNCATEGORIZED SHOP',
    flow: 'expense',
  },
  // Same date as another row, to exercise the id tie-break in paging.
  {
    n: 14,
    account: T.card,
    date: '2026-06-12',
    amount: '-5.00',
    description: 'FAKE VENDING MACHINE',
    flow: 'expense',
  },
]

/** Daily balances in integer cents: account -> day index -> cents. */
function balanceCents(
  account: string,
  dayIndex: number,
  date: string,
): number | null {
  switch (account) {
    case T.checking:
      return 500_000 + dayIndex * 1000
    case T.savings:
      // A gap of three days (a missed sync) to exercise carry-forward.
      return date >= '2026-05-10' && date <= '2026-05-12' ? null : 1_000_000
    case T.card:
      return -(30_000 + dayIndex * 100)
    case T.brokerage:
      return 161_000
    case T.roth:
      return 2_000_000
    case T.loan:
      return -1_200_000
    case T.misc:
      return 25_000
    case T.closed:
      // Closed after the end of May: no snapshots after that.
      return date <= '2026-05-31' ? 10_000 : null
    default:
      return null
  }
}

export async function seedFakeData(
  db: Database,
  options: SeedOptions = {},
): Promise<void> {
  const nameRow = await db.execute<{ name: string }>(
    sql`select current_database() as name`,
  )
  const name = nameRow.rows[0]?.name ?? ''
  if (!LOCAL_DB_NAME.test(name) && !options.allowNonTestDatabase) {
    throw new Error(
      'Refusing to seed fake data: the database name does not contain "test"',
    )
  }
  const existing = await db.execute<{ n: number }>(
    sql`select ((select count(*) from accounts) + (select count(*) from transactions))::int as n`,
  )
  if ((existing.rows[0]?.n ?? 0) > 0) {
    throw new Error('Refusing to seed fake data: the database already has data')
  }

  await db.transaction(async (tx) => {
    await tx.insert(institutions).values([
      { id: fakeId('inst', 1), name: 'Acme Fake Bank', source: 'plaid' },
      { id: fakeId('inst', 2), name: 'Globex Fake Brokerage', source: 'plaid' },
      { id: fakeId('inst', 3), name: 'Initech Fake Credit', source: 'manual' },
    ])
    await tx.insert(accounts).values([
      {
        id: T.checking,
        institutionId: fakeId('inst', 1),
        name: 'Acme Checking',
        type: 'checking',
        last4: '0001',
      },
      {
        id: T.savings,
        institutionId: fakeId('inst', 1),
        name: 'Acme Savings',
        type: 'savings',
        last4: '0002',
      },
      {
        id: T.card,
        institutionId: fakeId('inst', 3),
        name: 'Initech Card',
        type: 'credit',
        last4: '0003',
      },
      {
        id: T.brokerage,
        institutionId: fakeId('inst', 2),
        name: 'Globex Brokerage',
        type: 'brokerage',
        last4: '0004',
      },
      {
        id: T.roth,
        institutionId: fakeId('inst', 2),
        name: 'Globex Roth IRA',
        type: 'retirement',
        last4: '0005',
      },
      {
        id: T.loan,
        institutionId: fakeId('inst', 1),
        name: 'Acme Auto Loan',
        type: 'loan',
        last4: '0006',
      },
      {
        id: T.closed,
        institutionId: fakeId('inst', 1),
        name: 'Acme Old Checking',
        type: 'checking',
        last4: '0007',
        isActive: false,
      },
      {
        id: T.misc,
        institutionId: fakeId('inst', 3),
        name: 'Initech Misc Asset',
        type: 'other',
      },
    ])
    await tx.insert(categories).values([
      { id: C.food, name: 'Food and Drink' },
      { id: C.groceries, name: 'Groceries', parentId: C.food },
      { id: C.restaurants, name: 'Restaurants', parentId: C.food },
      { id: C.housing, name: 'Housing' },
      { id: C.rent, name: 'Rent', parentId: C.housing },
      { id: C.income, name: 'Income' },
      { id: C.paycheck, name: 'Paycheck', parentId: C.income },
    ])
    await tx.insert(transactions).values(
      TRANSACTIONS.map((t) => ({
        id: fakeId('txn', t.n),
        accountId: t.account,
        date: t.date,
        amount: t.amount,
        description: t.description,
        merchant: t.merchant ?? null,
        categoryId: t.category ?? null,
        categorySource: t.category ? ('rule' as const) : null,
        pending: t.pending ?? false,
        source: 'plaid' as const,
        externalId: `fake-ext-${t.n}`,
        flowType: t.flow,
        transferPairId: t.pair ?? null,
      })),
    )

    const days = eachDay(FAKE.firstSnapshotDate, FAKE.lastSnapshotDate)
    const snapshots = Object.values(T).flatMap((account) =>
      days.flatMap((date, dayIndex) => {
        const cents = balanceCents(account, dayIndex, date)
        return cents === null
          ? []
          : [{ accountId: account, date, balance: centsToMoneyString(cents) }]
      }),
    )
    await tx.insert(balanceSnapshots).values(snapshots)

    await tx.insert(holdings).values([
      // An older day, to show that only the newest is returned.
      {
        accountId: T.brokerage,
        symbol: 'FAKEA',
        quantity: '9',
        securityName: 'Fake Corp A',
        securityType: 'equity',
        price: '99',
        marketValue: '891.00',
        asOf: '2026-06-14',
      },
      {
        accountId: T.brokerage,
        symbol: 'FAKEA',
        quantity: '10',
        securityName: 'Fake Corp A',
        securityType: 'equity',
        price: '100',
        marketValue: '1000.00',
        costBasis: '800.00',
        // Fake price time for one position only: the account's prices are
        // mixed, so the API falls back to the sync time.
        priceDatetime: new Date('2026-06-15T14:32:00Z'),
        asOf: '2026-06-15',
        createdAt: FAKE_HOLDINGS_SYNCED_AT,
      },
      {
        accountId: T.brokerage,
        symbol: 'FAKEB',
        quantity: '5.5',
        securityName: 'Fake Fund B',
        securityType: 'etf',
        price: '20',
        marketValue: '110.00',
        costBasis: '100.00',
        asOf: '2026-06-15',
        createdAt: FAKE_HOLDINGS_SYNCED_AT,
      },
      {
        accountId: T.brokerage,
        symbol: 'ID:fake-cash',
        quantity: '500',
        securityName: 'Fake Cash',
        securityType: 'cash',
        price: '1',
        marketValue: '500.00',
        asOf: '2026-06-15',
        createdAt: FAKE_HOLDINGS_SYNCED_AT,
      },
      {
        accountId: T.brokerage,
        symbol: 'FAKEC',
        quantity: '3',
        securityName: 'Fake Unpriced',
        securityType: 'equity',
        asOf: '2026-06-15',
        createdAt: FAKE_HOLDINGS_SYNCED_AT,
      },
      {
        accountId: T.roth,
        symbol: 'FAKEF',
        quantity: '100.12345678',
        securityName: 'Fake Index Fund',
        securityType: 'mutual fund',
        price: '199.77',
        marketValue: '20000.00',
        // Every priced position has a time: the API reports prices_as_of.
        priceDatetime: new Date('2026-06-14T20:00:00Z'),
        asOf: '2026-06-15',
        createdAt: FAKE_HOLDINGS_SYNCED_AT,
      },
    ])
  })
}
