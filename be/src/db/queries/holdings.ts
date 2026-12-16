import { sql } from 'drizzle-orm'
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
}

export interface HoldingPosition {
  symbol: string
  security_name: string | null
  security_type: string | null
  quantity: string
  price: string | null
  market_value: string | null
  cost_basis: string | null
}

export interface AccountHoldings {
  account_id: string
  account_name: string
  institution: string
  account_type: string
  /** Date of this account's latest holdings. */
  as_of: string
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
export async function getHoldings(db: Db): Promise<HoldingsResult> {
  const result = await rows<HoldingRow>(
    db,
    sql`
      select h.account_id, ${accountDisplayName} as account_name, i.name as institution,
             a.type::text as account_type, h.as_of::text as as_of, h.symbol,
             h.security_name, h.security_type,
             h.quantity::text as quantity, h.price::text as price,
             h.market_value::text as market_value,
             h.cost_basis::text as cost_basis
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
        total_market_value: '0.00',
        unpriced: 0,
        positions: [],
        cents: 0,
      }
      byAccount.set(r.account_id, group)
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
    })
  }

  let total = 0
  const accounts = [...byAccount.values()].map(({ cents, ...group }) => {
    total += cents
    return { ...group, total_market_value: centsToMoneyString(cents) }
  })
  return { total_market_value: centsToMoneyString(total), accounts }
}
