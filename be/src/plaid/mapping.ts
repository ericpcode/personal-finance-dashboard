/**
 * Pure mapping from Plaid shapes to our schema. No I/O.
 *
 * Money: Plaid sends JSON numbers. They are converted to integer cents and
 * formatted as numeric strings with exactly 2 decimals. Never stored as
 * floats.
 */
import type { Plaid } from 'plaid'
import { centsToMoneyString } from '../finance/money.js'

// Re-exported: callers and tests import it from here.
export { centsToMoneyString }

export type AccountTypeValue =
  | 'checking'
  | 'savings'
  | 'credit'
  | 'loan'
  | 'brokerage'
  | 'retirement'
  | 'crypto'
  | 'investment_other'
  | 'other'

/** Plaid decimal number to integer cents. */
export function plaidNumberToCents(value: number): number {
  return Math.round(value * 100)
}

/** Plaid reports money out as positive; we store money out as negative. */
export function transactionAmount(plaidAmount: number): string {
  return centsToMoneyString(-plaidNumberToCents(plaidAmount))
}

/**
 * Plaid reports credit and loan balances as positive amounts owed; we store
 * debt as negative. Other account types are stored as reported.
 */
export function balanceAmount(plaidType: string, current: number): string {
  const cents = plaidNumberToCents(current)
  const isDebt = plaidType === 'credit' || plaidType === 'loan'
  return centsToMoneyString(isDebt ? -cents : cents)
}

/**
 * Plaid's investment subtypes, in three closed lists (the strings are Plaid's
 * documented ones, lower-cased). An investment account is
 *   retirement  if its subtype is in RETIREMENT_SUBTYPES,
 *   crypto      for the two crypto subtypes,
 *   brokerage   if it is in LIQUID_SUBTYPES (the dashboard's "liquid"),
 *   investment_other  for everything else, including a missing subtype and
 *               any string not listed here. Nothing unrecognised is ever
 *               counted as liquid or as retirement.
 * "Rollover IRA" is not a Plaid subtype (Plaid reports it as "ira"); it is
 * listed anyway in case a provider sends it.
 */
const RETIREMENT_SUBTYPES = new Set([
  '401a',
  '401k',
  '403b',
  '457b',
  'ira',
  'rollover ira',
  'roth',
  'roth 401k',
  'roth 403b',
  'roth 457b',
  'roth pension',
  'roth profit sharing plan',
  'roth thrift savings plan',
  'thrift savings plan',
  'sep ira',
  'simple ira',
  'sarsep',
  'keogh',
  'pension',
  'profit sharing plan',
  'retirement',
  // Canada and the UK: registered retirement accounts.
  'lif',
  'lira',
  'lrif',
  'lrsp',
  'prif',
  'rlif',
  'rrif',
  'rrsp',
  'sipp',
])

const CRYPTO_SUBTYPES = new Set(['crypto exchange', 'non-custodial wallet'])

const LIQUID_SUBTYPES = new Set([
  'brokerage',
  'non-taxable brokerage account',
  'mutual fund',
  'stock plan',
  'ugma',
  'utma',
])

const SAVINGS_SUBTYPES = new Set(['savings', 'money market', 'cd', 'hsa'])

/**
 * Map Plaid type/subtype to our account_type enum. An unknown Plaid type maps
 * to other (not counted); an unknown investment subtype to investment_other
 * (counted, but neither liquid nor retirement).
 */
export function mapAccountType(
  type: string,
  subtype: string | null | undefined,
): AccountTypeValue {
  const sub = (subtype ?? '').toLowerCase()
  switch (type) {
    case 'depository':
      return SAVINGS_SUBTYPES.has(sub) ? 'savings' : 'checking'
    case 'credit':
      return 'credit'
    case 'loan':
      return 'loan'
    case 'investment':
    case 'brokerage':
      if (CRYPTO_SUBTYPES.has(sub)) return 'crypto'
      if (RETIREMENT_SUBTYPES.has(sub)) return 'retirement'
      if (LIQUID_SUBTYPES.has(sub)) return 'brokerage'
      return 'investment_other'
    default:
      return 'other'
  }
}

/** Last four digits from a mask, or null unless it is exactly 4 digits. */
export function lastFour(mask: string | null | undefined): string | null {
  return mask && /^[0-9]{4}$/.test(mask) ? mask : null
}

export interface MappedTransaction {
  externalId: string
  plaidAccountId: string
  date: string
  amount: string
  description: string
  merchant: string | null
  plaidCategory: string | null
  pending: boolean
  flowType: 'income' | 'expense'
}

/** Map one Plaid transaction. Category and transfer logic come later. */
export function mapTransaction(t: Plaid.Transaction): MappedTransaction {
  const pfc = t.personal_finance_category
  return {
    externalId: t.transaction_id,
    plaidAccountId: t.account_id,
    date: t.date,
    amount: transactionAmount(t.amount),
    description: t.name,
    merchant: t.merchant_name ?? null,
    plaidCategory: pfc ? `${pfc.primary} > ${pfc.detailed}` : null,
    pending: t.pending,
    flowType: pfc?.primary === 'INCOME' ? 'income' : 'expense',
  }
}

// ---------------------------------------------------------------------------
// Investments
// ---------------------------------------------------------------------------

/**
 * Plaid number to a numeric(24,8) string. toFixed produces the decimal text
 * directly (no float is stored); "-0.00000000" is normalized to zero.
 */
export function plaidNumberToDecimal8(value: number): string {
  if (!Number.isFinite(value)) throw new Error('Invalid decimal amount')
  const text = value.toFixed(8)
  return /^-0\.0+$/.test(text) ? text.slice(1) : text
}

/** Plaid money to a numeric(14,2) string, as reported (no sign change). */
export function plaidMoney(value: number): string {
  return centsToMoneyString(plaidNumberToCents(value))
}

/** Tickerless securities (and ticker collisions) are keyed by security ID. */
export function securityIdSymbol(securityId: string): string {
  return `ID:${securityId}`
}

/** Ticker if Plaid has a non-empty one, otherwise "ID:" + security_id. */
export function securitySymbol(
  securityId: string,
  security: Pick<Plaid.Security, 'ticker_symbol'> | undefined,
): string {
  const ticker = security?.ticker_symbol?.trim()
  return ticker ? ticker : securityIdSymbol(securityId)
}

export interface MappedHolding {
  plaidAccountId: string
  securityId: string
  symbol: string
  quantity: string
  costBasis: string | null
  securityName: string | null
  securityType: string | null
  price: string | null
  marketValue: string | null
  /** When `price` was current, as an ISO instant; null if unknown. */
  priceDatetime: Date | null
}

const ISO_DATETIME =
  /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})$/

/**
 * Plaid's institution_price_datetime as an instant, or null. Plaid warns the
 * time can be a placeholder such as 00:00:00: a time of exactly midnight is
 * treated as "no time given", since a date alone is not a price time. Also
 * null when there is no price, or the value does not parse.
 */
export function priceDatetime(
  value: string | null | undefined,
  price: number | null,
): Date | null {
  if (price === null || value === null || value === undefined) return null
  const match = ISO_DATETIME.exec(value)
  if (!match) return null
  const [, hh, mm, ss] = match
  if (hh === '00' && mm === '00' && ss === '00') return null
  const instant = new Date(value)
  return Number.isNaN(instant.getTime()) ? null : instant
}

/**
 * Map one account's holdings. Holdings are processed in security_id order, so
 * a ticker shared by two securities in one account goes to the same one every
 * day; the other falls back to its "ID:" symbol. That keeps symbols unique
 * per account, which the (account_id, symbol, as_of) unique key needs.
 * Holdings with no quantity can't be stored and are left out.
 */
export function mapHoldings(
  holdings: Plaid.Holding[],
  securities: Plaid.Security[],
): MappedHolding[] {
  return mapHoldingsDetailed(holdings, securities).mapped
}

/**
 * mapHoldings, plus how many holdings each account lost for having no
 * quantity (keyed by Plaid account id; the key is never printed).
 */
export function mapHoldingsDetailed(
  holdings: Plaid.Holding[],
  securities: Plaid.Security[],
): { mapped: MappedHolding[]; noQuantity: Map<string, number> } {
  const bySecurity = new Map(securities.map((s) => [s.security_id, s]))
  const sorted = [...holdings].sort((a, b) =>
    a.security_id < b.security_id ? -1 : a.security_id > b.security_id ? 1 : 0,
  )
  const used = new Set<string>()
  const out: MappedHolding[] = []
  const noQuantity = new Map<string, number>()
  for (const h of sorted) {
    if (h.quantity === null || h.quantity === undefined) {
      noQuantity.set(h.account_id, (noQuantity.get(h.account_id) ?? 0) + 1)
      continue
    }
    const security = bySecurity.get(h.security_id)
    let symbol = securitySymbol(h.security_id, security)
    const key = `${h.account_id}\u0000${symbol}`
    if (used.has(key)) symbol = securityIdSymbol(h.security_id)
    used.add(`${h.account_id}\u0000${symbol}`)
    out.push({
      plaidAccountId: h.account_id,
      securityId: h.security_id,
      symbol,
      quantity: plaidNumberToDecimal8(h.quantity),
      costBasis: h.cost_basis === null ? null : plaidMoney(h.cost_basis),
      securityName: security?.name ?? null,
      securityType: security?.type ?? null,
      price:
        h.institution_price === null
          ? null
          : plaidNumberToDecimal8(h.institution_price),
      marketValue:
        h.institution_value === null ? null : plaidMoney(h.institution_value),
      priceDatetime: priceDatetime(
        h.institution_price_datetime,
        h.institution_price,
      ),
    })
  }
  return { mapped: out, noQuantity }
}

export type TradeTypeValue =
  | 'buy'
  | 'sell'
  | 'dividend'
  | 'interest'
  | 'fee'
  | 'transfer'
  | 'reinvest'
  | 'other'

/** Plaid subtypes for income that was reinvested into the same holding. */
const REINVEST_SUBTYPES = new Set([
  'dividend reinvestment',
  'interest reinvestment',
  'long-term capital gain reinvestment',
  'short-term capital gain reinvestment',
])
/** Cash dividends and fund capital-gain distributions. */
const DIVIDEND_SUBTYPES = new Set([
  'dividend',
  'qualified dividend',
  'non-qualified dividend',
  'long-term capital gain',
  'short-term capital gain',
  'unqualified gain',
])
const INTEREST_SUBTYPES = new Set(['interest', 'interest receivable'])
/** Cash moving in or out of the account. */
const CASH_TRANSFER_SUBTYPES = new Set([
  'deposit',
  'withdrawal',
  'contribution',
  'distribution',
])
/** Securities moving between accounts. */
const SECURITY_TRANSFER_SUBTYPES = new Set(['transfer', 'send', 'request'])

/**
 * Map Plaid investment transaction type and subtype to our trade_type.
 *
 * Subtype wins where it is more specific than the type (Plaid files
 * reinvestments under `buy` and dividends under `cash`):
 * - reinvestment subtypes                      -> reinvest
 * - dividend and capital gain distributions    -> dividend
 * - interest, interest receivable              -> interest
 * - type `fee` (account, management, legal, transfer, trust, and
 *   miscellaneous fees, margin expense, taxes) -> fee
 * - type `buy` (buy, buy to cover)             -> buy
 * - type `sell` (sell, sell short)             -> sell
 * - deposit, withdrawal, contribution,
 *   distribution, transfer, send, request      -> transfer
 * - everything else (splits, mergers, spin offs, exercises, expirations,
 *   assignments, adjustments, cancels, pending credits/debits, return of
 *   principal, unknown or missing type)        -> other
 */
export function mapTradeType(
  type: string | null | undefined,
  subtype: string | null | undefined,
): TradeTypeValue {
  const sub = (subtype ?? '').toLowerCase()
  if (REINVEST_SUBTYPES.has(sub)) return 'reinvest'
  if (DIVIDEND_SUBTYPES.has(sub)) return 'dividend'
  if (INTEREST_SUBTYPES.has(sub)) return 'interest'
  switch (type) {
    case 'fee':
      return 'fee'
    case 'buy':
      return 'buy'
    case 'sell':
      return 'sell'
    case 'cash':
    case 'transfer':
      return CASH_TRANSFER_SUBTYPES.has(sub) ||
        SECURITY_TRANSFER_SUBTYPES.has(sub)
        ? 'transfer'
        : 'other'
    default:
      return 'other'
  }
}

export interface MappedTrade {
  plaidAccountId: string
  externalId: string
  date: string
  type: TradeTypeValue
  symbol: string | null
  quantity: string | null
  price: string | null
  amount: string
  fees: string
}

/**
 * Map one investment transaction, or null when it has no amount (amount is
 * required and can't be guessed).
 *
 * Sign: Plaid reports cash debits (buys) as positive and credits (sales,
 * dividends) as negative; we store positive = money in, so amount is flipped.
 * Plaid's amount is the complete value of the transaction, so it already
 * includes fees, as the schema comment requires; fees is a non-negative
 * breakdown of it. Quantity keeps Plaid's sign (positive buys, negative
 * sells).
 */
export function mapTrade(
  t: Plaid.InvestmentTransaction,
  securities: Map<string, Plaid.Security>,
): MappedTrade | null {
  if (t.amount === null || t.amount === undefined) return null
  return {
    plaidAccountId: t.account_id,
    externalId: t.investment_transaction_id,
    date: t.date,
    type: mapTradeType(t.type, t.subtype),
    symbol: t.security_id
      ? securitySymbol(t.security_id, securities.get(t.security_id))
      : null,
    quantity:
      t.quantity === null || t.quantity === undefined
        ? null
        : plaidNumberToDecimal8(t.quantity),
    price:
      t.price === null || t.price === undefined
        ? null
        : plaidNumberToDecimal8(t.price),
    amount: transactionAmount(t.amount),
    fees: centsToMoneyString(Math.abs(plaidNumberToCents(t.fees ?? 0))),
  }
}
