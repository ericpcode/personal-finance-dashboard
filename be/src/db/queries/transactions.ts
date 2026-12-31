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

/** How a page is ordered. Every order ends in id, so it is total. */
export const TRANSACTION_SORTS = [
  'newest',
  'amount_desc',
  'amount_asc',
] as const
export type TransactionSort = (typeof TRANSACTION_SORTS)[number]
export const DEFAULT_SORT: TransactionSort = 'newest'

/**
 * The row a page ended on, under the sort that made the page. `key` is the
 * absolute amount as numeric text (amount sorts only; null for newest). It
 * stays a string: the database compares it as numeric.
 */
export interface CursorPosition {
  sort: TransactionSort
  key: string | null
  date: string
  id: string
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** abs(numeric(14,2)) as Postgres prints it: no sign, exactly two decimals. */
const AMOUNT_KEY = /^\d{1,12}\.\d{2}$/

/** Opaque cursor for the row a page ended on: [sort, key, date, id]. */
export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(
    JSON.stringify([position.sort, position.key, position.date, position.id]),
  ).toString('base64url')
}

function isSort(value: unknown): value is TransactionSort {
  return (
    typeof value === 'string' &&
    (TRANSACTION_SORTS as readonly string[]).includes(value)
  )
}

function isDateAndId(date: unknown, id: unknown): boolean {
  return (
    typeof date === 'string' &&
    typeof id === 'string' &&
    isIsoDate(date) &&
    GUID.test(id)
  )
}

/**
 * Read a cursor. A legacy two-element [date, id] cursor (from before sorting
 * existed) reads as `newest`, so a page left open across a deploy still pages.
 */
export function decodeCursor(cursor: string): CursorPosition {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    )
    if (Array.isArray(parsed)) {
      if (parsed.length === 2 && isDateAndId(parsed[0], parsed[1])) {
        return {
          sort: 'newest',
          key: null,
          date: parsed[0] as string,
          id: parsed[1] as string,
        }
      }
      const [sort, key, date, id] = parsed as unknown[]
      if (parsed.length === 4 && isSort(sort)) {
        const keyOk =
          sort === 'newest'
            ? key === null
            : typeof key === 'string' && AMOUNT_KEY.test(key)
        if (keyOk && isDateAndId(date, id)) {
          return {
            sort,
            key: key as string | null,
            date: date as string,
            id: id as string,
          }
        }
      }
    }
  } catch {
    // Fall through to the one error below.
  }
  throw new InvalidCursorError('Invalid cursor')
}

/** A cursor made under one sort, sent with another. The message is safe to show. */
export class CursorSortMismatchError extends InvalidCursorError {}

/** Decode a cursor and check it was made under `sort`. */
export function decodeCursorFor(
  cursor: string,
  sort: TransactionSort,
): CursorPosition {
  const at = decodeCursor(cursor)
  if (at.sort !== sort) {
    throw new CursorSortMismatchError('Cursor is for a different sort')
  }
  return at
}

/**
 * Per sort: the ORDER BY, and the condition for "strictly after the cursor
 * row" in that order. Only these depend on the sort; the filters never do.
 * Amounts compare as numeric in SQL (never floats); equal amounts fall back
 * to date desc, then id desc, so the order is total and paging never skips
 * or repeats a row.
 */
const SORTS: Record<
  TransactionSort,
  { orderBy: SQL; after: (at: CursorPosition) => SQL }
> = {
  newest: {
    orderBy: sql`t.date desc, t.id desc`,
    after: (at) => sql`(t.date, t.id) < (${at.date}::date, ${at.id}::uuid)`,
  },
  // Every key descends, so one row comparison is exact.
  amount_desc: {
    orderBy: sql`abs(t.amount) desc, t.date desc, t.id desc`,
    after: (at) =>
      sql`(abs(t.amount), t.date, t.id) < (${at.key}::numeric, ${at.date}::date, ${at.id}::uuid)`,
  },
  // Mixed directions (amount up, date and id down), so a row comparison
  // would be wrong: spell the keyset condition out.
  amount_asc: {
    orderBy: sql`abs(t.amount) asc, t.date desc, t.id desc`,
    after: (at) =>
      sql`(abs(t.amount) > ${at.key}::numeric or (abs(t.amount) = ${at.key}::numeric and (t.date, t.id) < (${at.date}::date, ${at.id}::uuid)))`,
  },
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

/** What to match: every filter, with no paging. */
export interface TransactionsMatch {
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

export interface TransactionsFilter extends TransactionsMatch {
  limit: number
  /** Default `newest`. */
  sort?: TransactionSort
  /** From a previous page's next_cursor, made under the same sort. */
  cursor?: string
}

/**
 * The tables every transactions query reads, with the aliases the filter
 * conditions use (t, a, i, c). Shared so the list and the summary join alike.
 */
const FROM_TRANSACTIONS = sql`
      from transactions t
      join accounts a on a.id = t.account_id
      join institutions i on i.id = a.institution_id
      left join categories c on c.id = t.category_id`

/**
 * The one filter builder: the conditions for a match, never the cursor.
 * listTransactions and summarizeTransactions both use it, so the list and
 * its summary always cover the same rows.
 */
export function transactionFilterWhere(filter: TransactionsMatch): SQL[] {
  if (filter.uncategorized && filter.categoryId) {
    throw new InvalidFilterError(
      'categoryId and uncategorized cannot be combined',
    )
  }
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
  return where
}

export interface TransactionsPage {
  items: TransactionItem[]
  /** Pass as `cursor` for the next page; null on the last page. */
  next_cursor: string | null
}

/**
 * Transactions in the chosen order (default newest first: date, then id,
 * both descending; or by absolute amount, largest or smallest first), by
 * keyset cursor: a page starts strictly after the row the cursor names, so
 * rows added or removed elsewhere never repeat or skip a row. A cursor made
 * under another sort is rejected. Pending rows and transfers are included;
 * totals elsewhere never count pending rows.
 */
export async function listTransactions(
  db: Db,
  filter: TransactionsFilter,
): Promise<TransactionsPage> {
  const limit = Math.min(Math.max(1, filter.limit), MAX_PAGE_SIZE)
  const sort = filter.sort ?? DEFAULT_SORT
  const order = SORTS[sort]
  const where = transactionFilterWhere(filter)
  if (filter.cursor) {
    where.push(order.after(decodeCursorFor(filter.cursor, sort)))
  }

  const result = await rows<TransactionRow & { sort_key: string }>(
    db,
    sql`
      select t.id, t.date::text as date, t.amount::text as amount,
             t.description, t.merchant,
             t.account_id, ${accountDisplayName} as account_name,
             i.name as account_institution, a.last4 as account_last4,
             t.category_id, c.name as category_name,
             t.category_source::text as category_source,
             t.flow_type::text as flow_type, t.pending,
             abs(t.amount)::text as sort_key
      ${FROM_TRANSACTIONS}
      where ${sql.join(where, sql` and `)}
      order by ${order.orderBy}
      limit ${limit + 1}`,
  )

  const page = result.slice(0, limit)
  const last = page.at(-1)
  return {
    // sort_key is only for the cursor; it is not part of an item.
    items: page.map(({ sort_key, ...item }) => {
      void sort_key
      return item
    }),
    next_cursor:
      result.length > limit && last
        ? encodeCursor({
            sort,
            key: sort === 'newest' ? null : last.sort_key,
            date: last.date,
            id: last.id,
          })
        : null,
  }
}

/**
 * What the totals count: `income_expense` normally (transfers and pending
 * left out, as on the dashboard), `transfer` when the filter asks for
 * transfers only (then the posted transfers themselves are summed, as moves
 * between the owner's own accounts, never as income or spending).
 */
export type SummaryBasis = 'income_expense' | 'transfer'

export interface TransactionsSummary {
  basis: SummaryBasis
  /** Rows counted in the totals. */
  count: number
  /** Sum of the positive amounts counted (income and refunds). */
  money_in: string
  /** Sum of the negative amounts counted, as a positive amount. */
  money_out: string
  /** money_in - money_out, signed: the sum of the amounts counted. */
  net: string
  /** Matching rows left out because they are pending (transfers included). */
  excluded_pending: number
  /** Matching posted transfers left out (0 on the transfer basis). */
  excluded_transfers: number
}

type SummaryRow = Omit<TransactionsSummary, 'basis'>

/**
 * Totals over every row the filter matches (no paging: limit and cursor do
 * not apply). Sums run in SQL on numeric and come back as strings; empty
 * sums are coalesced to 0, so no match gives "0.00" and counts of 0. Each
 * matching row is in exactly one of count, excluded_pending and
 * excluded_transfers.
 */
export async function summarizeTransactions(
  db: Db,
  filter: TransactionsMatch,
): Promise<TransactionsSummary> {
  const where = transactionFilterWhere(filter)
  const basis: SummaryBasis =
    filter.flowType === 'transfer' ? 'transfer' : 'income_expense'
  const counted =
    basis === 'transfer'
      ? sql`not t.pending`
      : sql`not t.pending and t.flow_type <> 'transfer'::flow_type`
  const excludedTransfer =
    basis === 'transfer'
      ? sql`false`
      : sql`not t.pending and t.flow_type = 'transfer'::flow_type`
  const [row] = await rows<SummaryRow>(
    db,
    sql`
      select
        (count(*) filter (where ${counted}))::int as count,
        coalesce(sum(t.amount) filter (where ${counted} and t.amount > 0), 0)
          ::numeric(18,2)::text as money_in,
        coalesce(-sum(t.amount) filter (where ${counted} and t.amount < 0), 0)
          ::numeric(18,2)::text as money_out,
        coalesce(sum(t.amount) filter (where ${counted}), 0)
          ::numeric(18,2)::text as net,
        (count(*) filter (where t.pending))::int as excluded_pending,
        (count(*) filter (where ${excludedTransfer}))::int as excluded_transfers
      ${FROM_TRANSACTIONS}
      where ${sql.join(where, sql` and `)}`,
  )
  if (!row) throw new Error('Summary query returned no row')
  return { basis, ...row }
}
