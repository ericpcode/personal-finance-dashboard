/**
 * Transaction filters: what they are, how they live in the URL, and how they
 * become API parameters.
 *
 * The URL holds only choices, never data: a preset name or custom dates, a
 * flow type, and the opaque ids the API gave for an account or category (not
 * account numbers), and the sort. Every value is validated when read;
 * anything invalid is dropped silently and never echoed.
 */
import { transactionSortSchema } from '@/api/schemas.ts'
import type {
  FlowType,
  TransactionFilters,
  TransactionSort,
} from '@/api/types.ts'
import { addDays, isIsoDate } from '@/lib/time.ts'

export const PAGE_SIZE = 50

export const RANGE_PRESETS = [
  { value: 'this-month', label: 'This month' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'this-year', label: 'This year' },
  { value: 'custom', label: 'Custom range' },
] as const
export type RangePreset = (typeof RANGE_PRESETS)[number]['value']

export const FLOW_TYPES: { value: FlowType; label: string }[] = [
  { value: 'income', label: 'Income' },
  { value: 'expense', label: 'Expense' },
  { value: 'transfer', label: 'Transfer' },
]

/** Sort choices, default first. Amount sorts are by size, in or out. */
export const SORT_OPTIONS: { value: TransactionSort; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'amount_desc', label: 'Largest amount first' },
  { value: 'amount_asc', label: 'Smallest amount first' },
]

/** The Amount header's click cycle: newest, then largest, then smallest, then back. */
export function nextAmountSort(sort: TransactionSort): TransactionSort {
  if (sort === 'newest') return 'amount_desc'
  if (sort === 'amount_desc') return 'amount_asc'
  return 'newest'
}

/**
 * Accessible names (and titles) for the header buttons: the current order and
 * what a click does. Amount sorts are by size, so the name says so. Each starts
 * with the column's visible word, so voice control can find it.
 */
export function amountSortLabel(sort: TransactionSort): string {
  if (sort === 'amount_desc') {
    return 'Sort by amount, currently largest first. Click for smallest first.'
  }
  if (sort === 'amount_asc') {
    return 'Sort by amount, currently smallest first. Click for newest first.'
  }
  return 'Sort by amount. Click for largest first (money in or out).'
}

export function dateSortLabel(sort: TransactionSort): string {
  return sort === 'newest'
    ? 'Sort by date, currently newest first.'
    : 'Sort by date. Click for newest first.'
}

/** The category choice that means "rows with no category". Not a real id. */
export const UNCATEGORIZED = 'uncategorized'

export type Filters = {
  range?: RangePreset
  /** Custom range only (YYYY-MM-DD). Either end may be missing. */
  from?: string
  to?: string
  account?: string
  /** A category id, or UNCATEGORIZED. One field, so choosing one clears the other. */
  category?: string
  flow?: FlowType
  /**
   * The order. Not a filter (it never changes which rows match), but kept in
   * the URL the same way. Only a non-default sort is stored.
   */
  sort?: Exclude<TransactionSort, 'newest'>
}

// Ids are opaque tokens from the API: letters, digits, dash, underscore.
const ID = /^[A-Za-z0-9_-]{1,64}$/

const PRESET_VALUES = RANGE_PRESETS.map((p) => p.value) as string[]
const FLOW_VALUES = FLOW_TYPES.map((f) => f.value) as string[]

/** Read filters from a query string, keeping only valid values. */
export function parseFilters(params: URLSearchParams): Filters {
  const filters: Filters = {}
  const range = params.get('range')
  if (range && PRESET_VALUES.includes(range)) {
    filters.range = range as RangePreset
    if (filters.range === 'custom') {
      const from = params.get('from')
      const to = params.get('to')
      if (from && isIsoDate(from)) filters.from = from
      if (to && isIsoDate(to)) filters.to = to
    }
  }
  const account = params.get('account')
  if (account && ID.test(account)) filters.account = account
  const category = params.get('category')
  if (category && ID.test(category)) filters.category = category
  const flow = params.get('flow')
  if (flow && FLOW_VALUES.includes(flow)) filters.flow = flow as FlowType
  const sort = transactionSortSchema.safeParse(params.get('sort'))
  if (sort.success && sort.data !== 'newest') filters.sort = sort.data
  return filters
}

/** The query string for a set of filters (only what is set). */
export function toSearchParams(filters: Filters): URLSearchParams {
  const params = new URLSearchParams()
  if (filters.range) {
    params.set('range', filters.range)
    if (filters.range === 'custom') {
      if (filters.from) params.set('from', filters.from)
      if (filters.to) params.set('to', filters.to)
    }
  }
  if (filters.account) params.set('account', filters.account)
  if (filters.category) params.set('category', filters.category)
  if (filters.flow) params.set('flow', filters.flow)
  if (filters.sort) params.set('sort', filters.sort)
  return params
}

/** Whether anything is filtered (the sort alone does not count). */
export function hasActiveFilters(filters: Filters): boolean {
  return toSearchParams({ ...filters, sort: undefined }).toString() !== ''
}

/** Clearing the filters keeps the chosen sort. */
export function clearedFilters(filters: Filters): Filters {
  return filters.sort ? { sort: filters.sort } : {}
}

/**
 * Whether the filtered totals are shown: any account, category or type, or a
 * date choice other than "All dates". A custom range with neither date set
 * covers all dates, so on its own it does not count.
 */
export function hasSummaryFilters(filters: Filters): boolean {
  const dated =
    filters.range !== undefined &&
    (filters.range !== 'custom' || !!filters.from || !!filters.to)
  return dated || !!filters.account || !!filters.category || !!filters.flow
}

export function countActiveFilters(filters: Filters): number {
  return [
    filters.range,
    filters.account,
    filters.category,
    filters.flow,
  ].filter(Boolean).length
}

export type ResolvedRange =
  { ok: true; from?: string; to?: string } | { ok: false; reason: 'backwards' }

/**
 * Turn the date choice into from/to dates. Presets are relative to `today`
 * (a YYYY-MM-DD in APP_TIMEZONE), so a saved link means "last 30 days" on
 * the day it is opened, not on the day it was copied.
 */
export function resolveRange(filters: Filters, today: string): ResolvedRange {
  switch (filters.range) {
    case 'this-month':
      return { ok: true, from: `${today.slice(0, 7)}-01`, to: today }
    case '30d':
      return { ok: true, from: addDays(today, -29), to: today }
    case '90d':
      return { ok: true, from: addDays(today, -89), to: today }
    case 'this-year':
      return { ok: true, from: `${today.slice(0, 4)}-01-01`, to: today }
    case 'custom':
      // The API rejects a backwards range, so it is caught before asking.
      if (filters.from && filters.to && filters.from > filters.to) {
        return { ok: false, reason: 'backwards' }
      }
      return { ok: true, from: filters.from, to: filters.to }
    default:
      return { ok: true }
  }
}

/** API parameters for a resolved range. "Uncategorized" never sends a category id. */
export function toApiFilters(
  filters: Filters,
  range: { from?: string; to?: string },
): TransactionFilters {
  const api: TransactionFilters = { limit: PAGE_SIZE }
  if (range.from) api.from = range.from
  if (range.to) api.to = range.to
  if (filters.account) api.accountId = filters.account
  if (filters.category === UNCATEGORIZED) api.uncategorized = true
  else if (filters.category) api.categoryId = filters.category
  if (filters.flow) api.flowType = filters.flow
  if (filters.sort) api.sort = filters.sort
  return api
}
