/**
 * Counts-only diagnostics for the investments steps, so "Plaid returned
 * nothing" can be told apart from "we skipped it".
 *
 * OUTPUT RULE: lines built here contain only fixed words, whole numbers,
 * Plaid's account type and subtype (enum values), positions ("item 2 of 3",
 * "account 3 of 4") and Plaid error codes. Never an institution or account
 * name, last four, id, amount, or an error message. Accounts are identified
 * by position in the list; the Plaid account id is used only as an internal
 * key and is never printed.
 */
import { accountKind } from './accounts.js'

/** Why a holding returned by Plaid was not stored. A closed list. */
export const HOLDING_DROP_REASONS = [
  'no_quantity',
  'account_not_listed',
  'account_skipped',
] as const
export type HoldingDropReason = (typeof HOLDING_DROP_REASONS)[number]

/** Why an investment transaction returned by Plaid was not stored. */
export const TRADE_DROP_REASONS = ['no_amount', 'account_skipped'] as const
export type TradeDropReason = (typeof TRADE_DROP_REASONS)[number]

/** How one Plaid call ended. `null` means it was not made. */
export type CallOutcome =
  { kind: 'ok' } | { kind: 'skipped' | 'failed'; code: string } | null

export interface AccountStats {
  /** Plaid's type and subtype, already reduced to safe enum-like labels. */
  type: string
  subtype: string
  /** Plaid calls this an investment account (type investment or brokerage). */
  investmentType: boolean
  listedByHoldings: boolean
  holdingsReturned: number
  holdingsMapped: number
  holdingsDropped: Record<HoldingDropReason, number>
  /** Distinct securities its returned holdings refer to. */
  securities: number
  /** Today's stored rows that were deleted when nothing replaced them. */
  replacedWithZero: number | null
  tradesRequested: boolean
  listedByTrades: boolean
  tradesReturned: number
  tradesMapped: number
  tradesDropped: Record<TradeDropReason, number>
}

export interface InvestmentsDiag {
  /** False when the item's products don't include investments. */
  requested: boolean
  securitiesReturned: number | null
  holdings: CallOutcome
  trades: CallOutcome
  /** Insertion order is the position: accounts/get order, then extras. */
  accounts: Map<string, AccountStats>
}

export function createDiag(): InvestmentsDiag {
  return {
    requested: false,
    securitiesReturned: null,
    holdings: null,
    trades: null,
    accounts: new Map(),
  }
}

const INVESTMENT_TYPES = new Set(['investment', 'brokerage'])

/** The stats for an account, created (at the end of the list) if new. */
export function statsFor(
  diag: InvestmentsDiag,
  key: string,
  type?: string | null,
  subtype?: string | null,
): AccountStats {
  const existing = diag.accounts.get(key)
  if (existing) return existing
  const kind = accountKind(key, type, subtype)
  const stats: AccountStats = {
    type: kind.type,
    subtype: kind.subtype,
    investmentType: INVESTMENT_TYPES.has(kind.type),
    listedByHoldings: false,
    holdingsReturned: 0,
    holdingsMapped: 0,
    holdingsDropped: {
      no_quantity: 0,
      account_not_listed: 0,
      account_skipped: 0,
    },
    securities: 0,
    replacedWithZero: null,
    tradesRequested: false,
    listedByTrades: false,
    tradesReturned: 0,
    tradesMapped: 0,
    tradesDropped: { no_amount: 0, account_skipped: 0 },
  }
  diag.accounts.set(key, stats)
  return stats
}

/** Put every account /accounts/get returned in the list, in its order. */
export function seedAccounts(
  diag: InvestmentsDiag,
  list: { account_id: string; type: string; subtype?: string | null }[],
): void {
  for (const a of list) statsFor(diag, a.account_id, a.type, a.subtype)
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`

function dropped<R extends string>(counts: Record<R, number>): string {
  const entries = (Object.entries(counts) as [R, number][]).filter(
    ([, n]) => n > 0,
  )
  const total = entries.reduce((sum, [, n]) => sum + n, 0)
  if (total === 0) return 'dropped 0'
  return `dropped ${total} (${entries.map(([r, n]) => `${r} ${n}`).join(', ')})`
}

function callLine(
  prefix: string,
  label: string,
  outcome: CallOutcome,
): string | null {
  if (!outcome || outcome.kind === 'ok') return null
  return `${prefix}: ${label} ${outcome.kind} (${outcome.code})`
}

/**
 * The diagnostic lines for one item, `n` of `of` in the run. Nothing here
 * names the item, so the lines are safe in sync:all's output too.
 */
export function formatDiagnostics(
  diag: InvestmentsDiag,
  position: { n: number; of: number },
): string[] {
  const prefix = `Investments item ${position.n} of ${position.of}`
  if (!diag.requested) {
    return [`${prefix}: not requested (NOT_IN_PRODUCTS)`]
  }
  const lines: string[] = []
  for (const [label, outcome] of [
    ['holdings', diag.holdings],
    ['trades', diag.trades],
  ] as const) {
    const line = callLine(prefix, label, outcome)
    if (line) lines.push(line)
  }
  const holdingsOk = diag.holdings?.kind === 'ok'
  const tradesOk = diag.trades?.kind === 'ok'
  if (holdingsOk && diag.securitiesReturned !== null) {
    lines.push(`${prefix}: securities returned ${diag.securitiesReturned}`)
  }
  if (!holdingsOk && !tradesOk) return lines

  const total = diag.accounts.size
  let index = 0
  for (const s of diag.accounts.values()) {
    index += 1
    const seen =
      s.investmentType ||
      s.listedByHoldings ||
      s.listedByTrades ||
      s.holdingsReturned > 0 ||
      s.tradesReturned > 0
    if (!seen) continue
    const parts: string[] = []
    if (holdingsOk) {
      parts.push(
        !s.listedByHoldings && s.holdingsReturned === 0
          ? 'not in holdings response'
          : `holdings returned ${s.holdingsReturned}, mapped ${s.holdingsMapped}, ${dropped(s.holdingsDropped)}; securities ${s.securities}`,
      )
    }
    if (tradesOk) {
      parts.push(
        s.tradesRequested || s.listedByTrades || s.tradesReturned > 0
          ? `trades returned ${s.tradesReturned}, mapped ${s.tradesMapped}, ${dropped(s.tradesDropped)}`
          : 'trades not requested',
      )
    }
    if (s.replacedWithZero !== null) {
      parts.push(
        `replaced ${plural(s.replacedWithZero, 'stored row', 'stored rows')} with 0`,
      )
    }
    lines.push(
      `${prefix}, account ${index} of ${total} (${s.type}/${s.subtype}): ${parts.join('; ')}`,
    )
  }
  return lines
}
