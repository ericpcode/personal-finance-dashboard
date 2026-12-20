import { sql } from 'drizzle-orm'
import { type CardBill, planCardPayments } from '../../finance/cash.js'
import { getNetWorth } from './netWorth.js'
import { type Db, rows } from './run.js'

export interface CashAccount {
  id: string
  /** Display name: the nickname if set, else the bank's name. */
  name: string
  institution: string
  type: string
  last4: string | null
  balance: string
  /** Date of the balance snapshot used. */
  as_of: string
  /** True if this balance is older than the newest one counted. */
  stale: boolean
  /** Earliest posted transaction (YYYY-MM-DD), or null if there are none. */
  first_transaction_date: string | null
}

export interface CashView {
  /** Newest snapshot date counted (as /net-worth), or null if none. */
  as_of: string | null
  /** Exactly /net-worth `cash`: checking plus savings. */
  cash: string
  accounts: CashAccount[]
  /** Sum owed on cards that owe something (overpaid cards left out). */
  cards_owed_total: string
  /** cash - cards_owed_total. */
  cash_after_cards: string
  bills: CardBill[]
}

/** Earliest posted transaction per account, for the ids given. */
async function firstTransactionDates(
  db: Db,
  ids: string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const result = await rows<{ account_id: string; first: string }>(
    db,
    sql`
      select account_id, min(date)::text as first
      from transactions
      where not pending
        and account_id in (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
      group by account_id`,
  )
  return new Map(result.map((r) => [r.account_id, r.first]))
}

/**
 * Today's cash accounts and card balances. Built on getNetWorth, so the cash
 * total and the accounts counted are the Overview's by construction.
 */
export async function getCash(
  db: Db,
  options: { today: string },
): Promise<CashView> {
  const nw = await getNetWorth(db, {
    date: options.today,
    today: options.today,
  })
  const cashRows = nw.accounts.filter((a) => a.bucket === 'cash')
  const firsts = await firstTransactionDates(
    db,
    cashRows.map((a) => a.id),
  )
  const plan = planCardPayments(
    nw.cash,
    nw.accounts
      .filter((a) => a.type === 'credit' && a.owed !== null)
      .map((a) => ({
        id: a.id,
        name: a.name,
        institution: a.institution,
        last4: a.last4,
        owed: a.owed ?? '0.00',
        next_due_date: a.next_due_date,
        days_until_due: a.days_until_due,
      })),
  )
  return {
    as_of: nw.as_of,
    cash: nw.cash,
    accounts: cashRows.map((a) => ({
      id: a.id,
      name: a.name,
      institution: a.institution,
      type: a.type,
      last4: a.last4,
      balance: a.balance,
      as_of: a.as_of,
      stale: a.stale,
      first_transaction_date: firsts.get(a.id) ?? null,
    })),
    ...plan,
  }
}
