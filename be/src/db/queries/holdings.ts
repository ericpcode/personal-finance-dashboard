import { type SQL, sql } from 'drizzle-orm'
import { centsToMoneyString, moneyToCents } from '../../finance/money.js'
import { accountDisplayName } from './accountName.js'
import { type Db, rows } from './run.js'

type HoldingRow = {
  account_id: string
  account_name: string
  institution: string
  account_type: string
  as_of: string
  symbol: string
  security_name: string | null
  security_type: string | null
  quantity: string
  price: string | null
  market_value: string | null
  cost_basis: string | null
  price_as_of: string | null
  synced_at: string
}

export interface HoldingPosition {
  symbol: string
  security_name: string | null
  security_type: string | null
  quantity: string
  price: string | null
  market_value: string | null
  cost_basis: string | null
  /** When `price` was current (ISO UTC), if the institution said; else null. */
  price_as_of: string | null
}

export interface AccountHoldings {
  account_id: string
  account_name: string
  institution: string
  account_type: string
  /** Date of this account's latest holdings. */
  as_of: string
  /**
   * When the sync last wrote this account's holdings (ISO UTC): the newest
   * created_at of its latest rows. The sync deletes and re-inserts the day's
   * rows each run, so this is a real sync time, set for old rows too.
   */
  synced_at: string
  /**
   * The oldest price time among the priced positions (ISO UTC), set only
   * when every priced position has one. Null otherwise; then synced_at is
   * the time to show.
   */
  prices_as_of: string | null
  /** Sum of the positions that have a market value. */
  total_market_value: string
  /** Positions with no market value, left out of the total. */
  unpriced: number
  positions: HoldingPosition[]
}

export interface HoldingsResult {
  total_market_value: string
  accounts: AccountHoldings[]
}

/**
 * Each active account's latest holdings (its newest as_of), grouped by
 * account, biggest position first. Market values are added in integer
 * cents; positions without one are counted as `unpriced`.
 */
/** A timestamptz as a fixed-width ISO UTC string, so strings sort by time. */
function isoUtc(column: SQL): SQL {
  return sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
}

/**
 * Each account's prices_as_of: the oldest price time, if every priced
 * position has one. ISO UTC strings of one width compare as times.
 */
export function pricesAsOf(positions: HoldingPosition[]): string | null {
  const priced = positions.filter((p) => p.price !== null)
  if (priced.length === 0) return null
  let oldest: string | null = null
  for (const p of priced) {
    if (p.price_as_of === null) return null
    if (oldest === null || p.price_as_of < oldest) oldest = p.price_as_of
  }
  return oldest
}

export async function getHoldings(db: Db): Promise<HoldingsResult> {
  const result = await rows<HoldingRow>(
    db,
    sql`
      select h.account_id, ${accountDisplayName} as account_name, i.name as institution,
             a.type::text as account_type, h.as_of::text as as_of, h.symbol,
             h.security_name, h.security_type,
             h.quantity::text as quantity, h.price::text as price,
             h.market_value::text as market_value,
             h.cost_basis::text as cost_basis,
             ${isoUtc(sql`h.price_datetime`)} as price_as_of,
             ${isoUtc(sql`h.created_at`)} as synced_at
      from holdings h
      join accounts a on a.id = h.account_id
      join institutions i on i.id = a.institution_id
      where a.is_active
        and h.as_of = (
          select max(as_of) from holdings where account_id = h.account_id
        )
      order by i.name, ${accountDisplayName}, a.name, a.id, h.market_value desc nulls last, h.symbol`,
  )

  const byAccount = new Map<string, AccountHoldings & { cents: number }>()
  for (const r of result) {
    let group = byAccount.get(r.account_id)
    if (!group) {
      group = {
        account_id: r.account_id,
        account_name: r.account_name,
        institution: r.institution,
        account_type: r.account_type,
        as_of: r.as_of,
        synced_at: r.synced_at,
        prices_as_of: null,
        total_market_value: '0.00',
        unpriced: 0,
        positions: [],
        cents: 0,
      }
      byAccount.set(r.account_id, group)
    } else if (r.synced_at > group.synced_at) {
      group.synced_at = r.synced_at
    }
    if (r.market_value === null) group.unpriced++
    else group.cents += moneyToCents(r.market_value)
    group.positions.push({
      symbol: r.symbol,
      security_name: r.security_name,
      security_type: r.security_type,
      quantity: r.quantity,
      price: r.price,
      market_value: r.market_value,
      cost_basis: r.cost_basis,
      price_as_of: r.price_as_of,
    })
  }

  let total = 0
  const accounts = [...byAccount.values()].map(({ cents, ...group }) => {
    total += cents
    return {
      ...group,
      prices_as_of: pricesAsOf(group.positions),
      total_market_value: centsToMoneyString(cents),
    }
  })
  return { total_market_value: centsToMoneyString(total), accounts }
}
