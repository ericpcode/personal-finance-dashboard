import type { Holdings } from '@/api/schemas.ts'
import { compareDecimal } from '@/lib/decimal.ts'

export type HoldingsAccount = Holdings['accounts'][number]
export type Position = HoldingsAccount['positions'][number]

export const TOP_N = 10

/** Plaid gives a security without a ticker the symbol "ID:" plus an id. */
const NO_TICKER = /^ID:/

/** The name to show for a position: its security name, else its ticker. */
export function positionName(p: Position): string {
  if (p.security_name?.trim()) return p.security_name.trim()
  return NO_TICKER.test(p.symbol) ? 'Unnamed security' : p.symbol
}

/** The ticker, only if there is a real one worth showing next to the name. */
export function positionTicker(p: Position): string | null {
  if (NO_TICKER.test(p.symbol) || !p.symbol.trim()) return null
  return p.symbol === positionName(p) ? null : p.symbol
}

export type TopRow = {
  /** The bar's label: the ticker, or the name when there is no ticker. */
  label: string
  name: string
  accountLabel: string
  /** The API's market value string. */
  marketValue: string
}

export type TopHoldings = {
  rows: TopRow[]
  /** Positions that have a market value (the ones that can be ranked). */
  priced: number
  /** Priced positions left out of the chart because only TOP_N are shown. */
  hidden: number
  /** Positions with no market value; they cannot be ranked. */
  unpriced: number
}

/**
 * The largest positions across every account, biggest first. Ranking compares
 * the market-value strings (compareDecimal), so nothing is added up. Ties keep
 * the API's order. The same security in two accounts is two rows.
 */
export function selectTopHoldings(
  accounts: readonly HoldingsAccount[],
  labelFor: (account: HoldingsAccount) => string,
  limit = TOP_N,
): TopHoldings {
  const all: TopRow[] = []
  let unpriced = 0
  for (const account of accounts) {
    const accountLabel = labelFor(account)
    for (const p of account.positions) {
      if (p.market_value === null) {
        unpriced += 1
        continue
      }
      all.push({
        label: positionTicker(p) ?? positionName(p),
        name: positionName(p),
        accountLabel,
        marketValue: p.market_value,
      })
    }
  }
  const ranked = [...all].sort((a, b) =>
    compareDecimal(b.marketValue, a.marketValue),
  )
  const shown = ranked.slice(0, limit)
  // When a label repeats (same ticker in two accounts), say which account.
  const counts = new Map<string, number>()
  for (const r of shown) counts.set(r.label, (counts.get(r.label) ?? 0) + 1)
  const rows = shown.map((r) =>
    (counts.get(r.label) ?? 0) > 1
      ? { ...r, label: `${r.label} (${r.accountLabel})` }
      : r,
  )
  return {
    rows,
    priced: all.length,
    hidden: all.length - rows.length,
    unpriced,
  }
}
