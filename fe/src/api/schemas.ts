/**
 * Zod schemas for every read-API response (docs/API.md). Every response is
 * parsed here at the boundary, so a bad response throws instead of rendering
 * garbage. Money stays a string; the schema only checks it looks like money.
 * Unknown extra fields are ignored so the backend can add fields safely.
 */
import { z } from 'zod'

/** "-12360.00": a decimal string with two decimals. Never a JSON number. */
const money = z.string().regex(/^-?\d+\.\d{2}$/, 'money')
/** Quantities and prices have more decimals ("10.00000000"). */
const decimal = z.string().regex(/^-?\d+(\.\d+)?$/, 'decimal')
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date')
/** An instant in UTC, as the backend writes it ("2026-06-15T14:32:00.000Z"). */
const isoDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, 'datetime')
const isoMonth = z.string().regex(/^\d{4}-\d{2}$/, 'month')
const id = z.string().min(1)

export const accountTypes = [
  'checking',
  'savings',
  'credit',
  'loan',
  'brokerage',
  'retirement',
  'crypto',
  'investment_other',
  'other',
] as const
const accountType = z.enum(accountTypes)

export const buckets = [
  'cash',
  'investments',
  'credit_debt',
  'excluded',
] as const
const bucket = z.enum(buckets)

export const flowTypes = ['income', 'expense', 'transfer'] as const
const flowType = z.enum(flowTypes)

export const accountSchema = z.object({
  id,
  /** The display name: the owner's nickname if set, else the bank's name. */
  name: z.string(),
  /** The bank-provided name. */
  bank_name: z.string(),
  type: accountType,
  institution: z.string(),
  last4: z.string().nullable(),
  is_active: z.boolean(),
  balance: money.nullable(),
  balance_as_of: isoDate.nullable(),
  bucket,
})
export const accountsResponseSchema = z.object({
  accounts: z.array(accountSchema),
})

export const categorySchema = z.object({
  id,
  name: z.string(),
  /** Null for a top-level category. */
  parent_id: id.nullable(),
})
export const categoriesResponseSchema = z.object({
  categories: z.array(categorySchema),
})

export const netWorthAccountSchema = z.object({
  id,
  name: z.string(),
  institution: z.string(),
  type: accountType,
  last4: z.string().nullable(),
  balance: money,
  as_of: isoDate,
  holdings_value: money.nullable(),
  bucket,
  stale: z.boolean(),
  /** Owed on a credit or loan account: negative = overpaid. Null for others. */
  owed: money.nullable(),
  /** Next payment due date; null unless an open card owes a balance and has a due day. */
  next_due_date: isoDate.nullable(),
  days_until_due: z.number().int().nonnegative().nullable(),
})

/** The split shared by the net worth card and each history point. */
const netWorthTotals = {
  cash: money,
  /** All investments: liquid + retirement + other. */
  investments: money,
  /** Brokerage and crypto: can be sold, but not the same as cash. */
  investments_liquid: money,
  investments_retirement: money,
  /** HSA, 529, annuities, and subtypes that are not recognised. */
  investments_other: money,
  /** cash + investments_liquid. */
  liquid_assets: money,
  total_assets: money,
  /** Credit cards plus loans; negative when owed. Unchanged. */
  credit_debt: money,
  /** Owed on credit cards (positive = owed, negative = overpaid in total). */
  credit_card_owed: money,
  /** Owed on loans. credit_card_owed + loan_owed = -credit_debt. */
  loan_owed: money,
  net_worth: money,
  /** Cash after debt (cash + credit_debt). */
  liquid: money,
}

export const netWorthSchema = z.object({
  ...netWorthTotals,
  as_of: isoDate.nullable(),
  /** Newest snapshot date among the credit cards; null if there are none. */
  credit_card_as_of: isoDate.nullable(),
  accounts: z.array(netWorthAccountSchema),
})

export const netWorthHistorySchema = z.object({
  from: isoDate,
  to: isoDate,
  points: z.array(z.object({ date: isoDate, ...netWorthTotals })),
})

export const monthlySummarySchema = z.object({
  from: isoMonth,
  to: isoMonth,
  months: z.array(
    z.object({ month: isoMonth, income: money, expenses: money, net: money }),
  ),
})

/** GET /api/cash: today's cash accounts and the cards that owe a balance. */
export const cashSchema = z.object({
  as_of: isoDate.nullable(),
  /** The same string as /net-worth `cash`. */
  cash: money,
  accounts: z.array(
    z.object({
      id,
      name: z.string(),
      institution: z.string(),
      type: accountType,
      last4: z.string().nullable(),
      balance: money,
      as_of: isoDate,
      stale: z.boolean(),
      first_transaction_date: isoDate.nullable(),
    }),
  ),
  /** Sum owed on owing cards; overpaid cards are left out. */
  cards_owed_total: money,
  /** cash - cards_owed_total, worked out by the backend in exact cents. */
  cash_after_cards: money,
  bills: z.array(
    z.object({
      id,
      name: z.string(),
      institution: z.string(),
      last4: z.string().nullable(),
      owed: money,
      next_due_date: isoDate.nullable(),
      days_until_due: z.number().int().nonnegative().nullable(),
      /** Cash left after paying this card and every one before it. */
      cash_after: money,
    }),
  ),
})

export const spendingSchema = z.object({
  from: isoDate,
  to: isoDate,
  level: z.enum(['top', 'detailed']),
  total: money,
  categories: z.array(
    z.object({
      category_id: id.nullable(),
      name: z.string(),
      parent_id: id.nullable(),
      parent_name: z.string().nullable(),
      transactions: z.number().int().nonnegative(),
      amount: money,
    }),
  ),
})

export const transactionSchema = z.object({
  id,
  date: isoDate,
  amount: money,
  description: z.string(),
  merchant: z.string().nullable(),
  account_id: id,
  /** The account's display name (nickname if set). */
  account_name: z.string(),
  /** The institution's name. */
  account_institution: z.string(),
  account_last4: z.string().nullable(),
  category_id: id.nullable(),
  category_name: z.string().nullable(),
  category_source: z.string().nullable(),
  flow_type: flowType,
  pending: z.boolean(),
})
/**
 * GET /api/transactions `sort`: the order of the list. Amount sorts are by
 * absolute size, so large money in and out both count; ties run newest
 * first. A cursor only pages the sort that made it.
 */
export const TRANSACTION_SORTS = [
  'newest',
  'amount_desc',
  'amount_asc',
] as const
export const transactionSortSchema = z.enum(TRANSACTION_SORTS)
export type TransactionSort = z.infer<typeof transactionSortSchema>

export const transactionsSchema = z.object({
  items: z.array(transactionSchema),
  next_cursor: z.string().nullable(),
})

/** GET /api/transactions/summary: totals over every row the filters match. */
export const transactionSummarySchema = z.object({
  /** "transfer" when the filter is transfers only: then transfers are summed. */
  basis: z.enum(['income_expense', 'transfer']),
  count: z.number().int().nonnegative(),
  /** Positive amounts counted (income and refunds). */
  money_in: money,
  /** Negative amounts counted, as a positive amount. */
  money_out: money,
  /** money_in - money_out, signed. */
  net: money,
  excluded_pending: z.number().int().nonnegative(),
  excluded_transfers: z.number().int().nonnegative(),
})

export const holdingsSchema = z.object({
  total_market_value: money,
  accounts: z.array(
    z.object({
      account_id: id,
      account_name: z.string(),
      institution: z.string(),
      account_type: accountType,
      as_of: isoDate,
      /** When the sync last wrote this account's holdings. */
      synced_at: isoDateTime,
      /** Oldest price time, set only when every priced position has one. */
      prices_as_of: isoDateTime.nullable(),
      total_market_value: money,
      unpriced: z.number().int().nonnegative(),
      positions: z.array(
        z.object({
          symbol: z.string(),
          security_name: z.string().nullable(),
          security_type: z.string().nullable(),
          quantity: decimal,
          price: decimal.nullable(),
          market_value: money.nullable(),
          cost_basis: money.nullable(),
          /** When the price was current, if the institution said. */
          price_as_of: isoDateTime.nullable(),
        }),
      ),
    }),
  ),
})

export type AccountsResponse = z.infer<typeof accountsResponseSchema>
export type CategoriesResponse = z.infer<typeof categoriesResponseSchema>
export type Category = z.infer<typeof categorySchema>
export type NetWorth = z.infer<typeof netWorthSchema>
export type NetWorthAccount = z.infer<typeof netWorthAccountSchema>
export type NetWorthHistory = z.infer<typeof netWorthHistorySchema>
export type MonthlySummary = z.infer<typeof monthlySummarySchema>
export type Cash = z.infer<typeof cashSchema>
export type CashBill = Cash['bills'][number]
export type SpendingByCategory = z.infer<typeof spendingSchema>
export type TransactionsPage = z.infer<typeof transactionsSchema>
export type TransactionSummary = z.infer<typeof transactionSummarySchema>
export type Holdings = z.infer<typeof holdingsSchema>
