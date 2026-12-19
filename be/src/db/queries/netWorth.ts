import { sql } from 'drizzle-orm'
import { daysBetween } from '../../config/time.js'
import {
  bucketForAccountType,
  debtClassForAccountType,
  type NetWorthBucket,
  type NetWorthTotals,
  totalsFromBalances,
} from '../../finance/netWorth.js'
import { accountDisplayName } from './accountName.js'
import { type Db, rows } from './run.js'

type BreakdownRow = {
  id: string
  name: string
  institution: string
  type: string
  last4: string | null
  balance: string
  as_of: string
  holdings_value: string | null
}

export interface NetWorthAccount extends BreakdownRow {
  bucket: NetWorthBucket
  /** True if this balance is older than the newest one counted. */
  stale: boolean
}

export interface NetWorth extends NetWorthTotals {
  /** Newest snapshot date counted, or null if there are no snapshots. */
  as_of: string | null
  /**
   * Newest snapshot date among the counted credit cards (the date of the
   * latest sync that updated one), or null if there are none. A date only:
   * snapshots keep no time of day.
   */
  credit_card_as_of: string | null
  accounts: NetWorthAccount[]
}

/**
 * Net worth on a date (default: the caller passes today): each account's
 * latest snapshot on or before that date. An account counts if it has such
 * a snapshot and is either active or was still reporting on that date.
 * Investment accounts use the snapshot, not holdings (see finance/netWorth.ts);
 * `holdings_value` is informational only.
 */
export async function getNetWorth(
  db: Db,
  options: { date: string },
): Promise<NetWorth> {
  const result = await rows<BreakdownRow>(
    db,
    sql`
      select a.id, ${accountDisplayName} as name, i.name as institution, a.type::text as type, a.last4,
             s.balance::text as balance, s.date::text as as_of,
             h.value::text as holdings_value
      from accounts a
      join institutions i on i.id = a.institution_id
      join lateral (
        select balance, date from balance_snapshots
        where account_id = a.id and date <= ${options.date}::date
        order by date desc
        limit 1
      ) s on true
      left join lateral (
        select sum(market_value)::numeric(18,2) as value
        from holdings
        where account_id = a.id
          and as_of = (
            select max(as_of) from holdings
            where account_id = a.id and as_of <= ${options.date}::date
          )
      ) h on true
      where a.is_active
         or ${options.date}::date <= (
              select max(date) from balance_snapshots where account_id = a.id
            )
      order by i.name, ${accountDisplayName}, a.name, a.id`,
  )

  const counted = result.filter(
    (r) => bucketForAccountType(r.type) !== 'excluded',
  )
  const asOf = counted.reduce<string | null>(
    (max, r) => (max === null || r.as_of > max ? r.as_of : max),
    null,
  )
  const cardAsOf = result
    .filter((r) => debtClassForAccountType(r.type) === 'credit_card')
    .reduce<string | null>(
      (max, r) => (max === null || r.as_of > max ? r.as_of : max),
      null,
    )
  return {
    ...totalsFromBalances(result),
    as_of: asOf,
    credit_card_as_of: cardAsOf,
    accounts: result.map((r) => ({
      ...r,
      bucket: bucketForAccountType(r.type),
      stale: asOf !== null && r.as_of < asOf,
    })),
  }
}

export interface NetWorthPoint extends NetWorthTotals {
  date: string
}

type HistoryRow = { date: string; type: string; balance: string }

/**
 * One point per day from `from` to `to`: each account's last known balance
 * on or before that day, split like getNetWorth. An account starts at its
 * first snapshot, and an inactive one stops after its last. Days where no
 * counted account has a balance yet are left out.
 */
export async function getNetWorthHistory(
  db: Db,
  options: { from: string; to: string },
): Promise<NetWorthPoint[]> {
  const span = daysBetween(options.from, options.to)
  const result = await rows<HistoryRow>(
    db,
    sql`
      with days as (
        select (${options.from}::date + g.n)::date as day
        from generate_series(0, ${span}::int) as g(n)
      )
      select days.day::text as date, a.type::text as type,
             sum(s.balance)::numeric(18,2)::text as balance
      from days
      cross join accounts a
      cross join lateral (
        select balance from balance_snapshots
        where account_id = a.id and date <= days.day
        order by date desc
        limit 1
      ) s
      where a.is_active
         or days.day <= (
              select max(date) from balance_snapshots where account_id = a.id
            )
      group by days.day, a.type
      order by days.day, a.type`,
  )

  const byDay = new Map<string, { type: string; balance: string }[]>()
  for (const r of result) {
    const list = byDay.get(r.date) ?? []
    list.push({ type: r.type, balance: r.balance })
    byDay.set(r.date, list)
  }
  const points: NetWorthPoint[] = []
  for (const [date, items] of byDay) {
    if (items.every((i) => bucketForAccountType(i.type) === 'excluded')) {
      continue
    }
    points.push({ date, ...totalsFromBalances(items) })
  }
  return points
}
