import { sql } from 'drizzle-orm'
import { centsToMoneyString, moneyToCents } from '../../finance/money.js'
import { type Db, rows } from './run.js'

export type CategoryLevel = 'top' | 'detailed'

type CategoryRow = {
  category_id: string | null
  name: string | null
  parent_id: string | null
  parent_name: string | null
  transactions: number
  amount: string
}

export interface CategorySpending {
  /** null for transactions with no category. */
  category_id: string | null
  name: string
  /** Detailed level only: the top-level category it sits under. */
  parent_id: string | null
  parent_name: string | null
  transactions: number
  /** Net spending (negative); refunds are netted in. */
  amount: string
}

export interface SpendingByCategory {
  from: string
  to: string
  level: CategoryLevel
  /** Sum of all categories (negative). */
  total: string
  categories: CategorySpending[]
}

/**
 * Spending per category between two dates (inclusive). Counts flow_type
 * expense only (so transfers and income are excluded) and never pending
 * rows. `top` rolls detailed categories up into their top-level category;
 * `detailed` keeps them apart. Uncategorized spending is its own row.
 * Biggest spending first.
 */
export async function getSpendingByCategory(
  db: Db,
  options: { from: string; to: string; level: CategoryLevel },
): Promise<SpendingByCategory> {
  const top = options.level === 'top'
  const result = await rows<CategoryRow>(
    db,
    sql`
      select ${top ? sql`coalesce(p.id, c.id)` : sql`c.id`} as category_id,
             ${top ? sql`coalesce(p.name, c.name)` : sql`c.name`} as name,
             ${top ? sql`null::uuid` : sql`p.id`} as parent_id,
             ${top ? sql`null::text` : sql`p.name`} as parent_name,
             count(*)::int as transactions,
             sum(t.amount)::numeric(18,2)::text as amount
      from transactions t
      left join categories c on c.id = t.category_id
      left join categories p on p.id = c.parent_id
      where t.flow_type = 'expense'
        and not t.pending
        and t.date >= ${options.from}::date
        and t.date <= ${options.to}::date
      group by 1, 2, 3, 4
      order by sum(t.amount) asc, 2, 1`,
  )
  const categories = result.map((r) => ({
    category_id: r.category_id,
    name: r.name ?? 'Uncategorized',
    parent_id: r.parent_id,
    parent_name: r.parent_name,
    transactions: r.transactions,
    amount: r.amount,
  }))
  const total = categories.reduce((sum, c) => sum + moneyToCents(c.amount), 0)
  return {
    from: options.from,
    to: options.to,
    level: options.level,
    total: centsToMoneyString(total),
    categories,
  }
}
