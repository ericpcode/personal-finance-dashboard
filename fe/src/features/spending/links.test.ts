import { describe, expect, it } from 'vitest'
import {
  parseFilters,
  resolveRange,
  toApiFilters,
} from '@/features/transactions/filters.ts'
import { transactionsLink } from './links.ts'
import { monthRange, periodRange } from './spendingMonth.ts'

const month = (m: string) => monthRange(m)

const filtersOf = (link: string) =>
  parseFilters(new URL(link, 'http://x').searchParams)

describe('transactionsLink', () => {
  it('builds the Transactions URL for a category and month', () => {
    expect(transactionsLink(month('2026-06'), 'cat-1')).toBe(
      '/transactions?range=custom&from=2026-06-01&to=2026-06-30&category=cat-1&flow=expense',
    )
  })

  it('links a whole year, January 1 to December 31', () => {
    expect(
      transactionsLink(periodRange({ kind: 'year', year: '2025' }), 'cat-1'),
    ).toBe(
      '/transactions?range=custom&from=2025-01-01&to=2025-12-31&category=cat-1&flow=expense',
    )
  })

  it('uses the last real day of the month, including leap years', () => {
    expect(transactionsLink(month('2026-02'), 'c')).toContain('to=2026-02-28')
    expect(transactionsLink(month('2028-02'), 'c')).toContain('to=2028-02-29')
    expect(transactionsLink(month('2026-12'), 'c')).toContain('to=2026-12-31')
  })

  it('links Uncategorized with the uncategorized choice', () => {
    expect(transactionsLink(month('2026-06'), null)).toBe(
      '/transactions?range=custom&from=2026-06-01&to=2026-06-30&category=uncategorized&flow=expense',
    )
  })

  it('is read back by the Transactions page exactly as intended', () => {
    const filters = filtersOf(transactionsLink(month('2026-03'), 'abc-123'))
    expect(filters).toEqual({
      range: 'custom',
      from: '2026-03-01',
      to: '2026-03-31',
      category: 'abc-123',
      flow: 'expense',
    })
    const range = resolveRange(filters, '2026-06-15')
    expect(range).toEqual({ ok: true, from: '2026-03-01', to: '2026-03-31' })
    expect(
      toApiFilters(filters, { from: '2026-03-01', to: '2026-03-31' }),
    ).toMatchObject({ categoryId: 'abc-123', flowType: 'expense' })
  })

  it('asks the API for uncategorized, never a category id', () => {
    const filters = filtersOf(transactionsLink(month('2026-03'), null))
    const api = toApiFilters(filters, { from: '2026-03-01', to: '2026-03-31' })
    expect(api.uncategorized).toBe(true)
    expect(api.categoryId).toBeUndefined()
  })
})
