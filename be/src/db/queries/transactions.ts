import { type SQL, sql } from 'drizzle-orm'
import { isIsoDate } from '../../config/time.js'
import { accountDisplayName } from './accountName.js'
import { type Db, rows } from './run.js'

export const DEFAULT_PAGE_SIZE = 50
export const MAX_PAGE_SIZE = 200

export type FlowType = 'income' | 'expense' | 'transfer'

/** A bad cursor. The message is safe to show. */
export class InvalidCursorError extends Error {}

/** Filters that can't be combined. The message is safe to show. */
export class InvalidFilterError extends Error {}

interface CursorPosition {
  date: string
  id: string
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Opaque cursor for the row a page ended on. */
export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(JSON.stringify([position.date, position.id])).toString(
    'base64url',
  )
}

export function decodeCursor(cursor: string): CursorPosition {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    )
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string' &&
      isIsoDate(parsed[0]) &&
      GUID.test(parsed[1])
    ) {
      return { date: parsed[0], id: parsed[1] }
    }
  } catch {
    // Fall through to the one error below.
  }
  throw new InvalidCursorError('Invalid cursor')
}

type TransactionRow = {
  id: string
  date: string
  amount: string
  description: string
  merchant: string | null
  account_id: string
  /** The account's display name (nickname if set, else the bank's name). */
  account_name: string
  /** The institution's name. */
  account_institution: string
  account_last4: string | null
  category_id: string | null
  category_name: string | null
  category_source: string | null
  flow_type: FlowType
  pending: boolean
}

export type TransactionItem = TransactionRow

export interface TransactionsFilter {
  limit: number
  /** From a previous page's next_cursor. */
  cursor?: string
  /** Inclusive dates. */
  from?: string
  to?: string
  accountId?: string
  /** A top-level category also matches its child categories. */
  categoryId?: string
  /**
   * Only rows with no category that are not transfers (transfers never need
   * a category). Can't be combined with `categoryId`.
   */
  uncategorized?: boolean
  flowType?: FlowType
}

export interface TransactionsPage {
  items: TransactionItem[]
  /** Pass as `cursor` for the next page; null on the last page. */
  next_cursor: string | null
}

/**
 * Transactions, newest first (date, then id, both descending), by keyset
 * cursor: a page starts strictly after the row the cursor names, so rows
 * added or removed elsewhere never repeat or skip a row. Pending rows are
 * included and flagged; totals elsewhere never count them.
 */
export async function listTransactions(
  db: Db,
  filter: TransactionsFilter,
): Promise<TransactionsPage> {
  if (filter.uncategorized && filter.categoryId) {
    throw new InvalidFilterError(
      'categoryId and uncategorized cannot be combined',
    )
  }
  const limit = Math.min(Math.max(1, filter.limit), MAX_PAGE_SIZE)
  const where: SQL[] = [sql`true`]
  if (filter.from) where.push(sql`t.date >= ${filter.from}::date`)
  if (filter.to) where.push(sql`t.date <= ${filter.to}::date`)
  if (filter.accountId)
    where.push(sql`t.account_id = ${filter.accountId}::uuid`)
  if (filter.categoryId) {
    where.push(
      sql`(t.category_id = ${filter.categoryId}::uuid or c.parent_id = ${filter.categoryId}::uuid)`,
    )
  }
  if (filter.uncategorized) {
    where.push(
      sql`(t.category_id is null and t.flow_type <> 'transfer'::flow_type)`,
    )
  }
  if (filter.flowType) {
    where.push(sql`t.flow_type = ${filter.flowType}::flow_type`)
  }
  if (filter.cursor) {
    const at = decodeCursor(filter.cursor)
    where.push(sql`(t.date, t.id) < (${at.date}::date, ${at.id}::uuid)`)
  }

  const result = await rows<TransactionRow>(
    db,
    sql`
      select t.id, t.date::text as date, t.amount::text as amount,
             t.description, t.merchant,
             t.account_id, ${accountDisplayName} as account_name,
             i.name as account_institution, a.last4 as account_last4,
             t.category_id, c.name as category_name,
             t.category_source::text as category_source,
             t.flow_type::text as flow_type, t.pending
      from transactions t
      join accounts a on a.id = t.account_id
      join institutions i on i.id = a.institution_id
      left join categories c on c.id = t.category_id
      where ${sql.join(where, sql` and `)}
      order by t.date desc, t.id desc
      limit ${limit + 1}`,
  )

  const items = result.slice(0, limit)
  const last = items.at(-1)
  return {
    items,
    next_cursor:
      result.length > limit && last
        ? encodeCursor({ date: last.date, id: last.id })
        : null,
  }
}
