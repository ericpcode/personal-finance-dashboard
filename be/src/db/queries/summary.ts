import { sql } from 'drizzle-orm'
import { addMonths, monthStart, nextMonthStart } from '../../config/time.js'
import { centsToMoneyString, moneyToCents } from '../../finance/money.js'
import { type Db, rows } from './run.js'

type MonthRow = { month: string; income: string; expenses: string }

export interface MonthlySummary {
  /** YYYY-MM */
  month: string
  /** Money in from income transactions (positive). */
  income: string
  /**
   * Net spending (negative): expense transactions with refunds netted in,
   * so a month with more refunds than spending would be positive.
   */
  expenses: string
  /** income + expenses. */
  net: string
}

/**
 * Income, expenses, and net for every month from `from` to `to`
 * (YYYY-MM, inclusive; months with no activity are returned as zeros).
 * Counts flow_type income and expense only, so transfers are excluded, and
 * never counts pending transactions. Dates are plain dates, bucketed as
 * stored.
 */
export async function getMonthlySummary(
  db: Db,
  options: { from: string; to: string },
): Promise<MonthlySummary[]> {
  const result = await rows<MonthRow>(
    db,
    sql`
      select to_char(date, 'YYYY-MM') as month,
             coalesce(sum(amount) filter (where flow_type = 'income'), 0)
               ::numeric(18,2)::text as income,
             coalesce(sum(amount) filter (where flow_type = 'expense'), 0)
               ::numeric(18,2)::text as expenses
      from transactions
      where not pending
        and flow_type in ('income', 'expense')
        and date >= ${monthStart(options.from)}::date
        and date < ${nextMonthStart(options.to)}::date
      group by 1
      order by 1`,
  )
  const byMonth = new Map(result.map((r) => [r.month, r]))
  const out: MonthlySummary[] = []
  for (let m = options.from; m <= options.to; m = addMonths(m, 1)) {
    const r = byMonth.get(m)
    const income = r?.income ?? '0.00'
    const expenses = r?.expenses ?? '0.00'
    out.push({
      month: m,
      income,
      expenses,
      net: centsToMoneyString(moneyToCents(income) + moneyToCents(expenses)),
    })
  }
  return out
}
