import { describe, expect, it } from 'vitest'
import {
  PAGE_SIZE,
  amountSortLabel,
  clearedFilters,
  dateSortLabel,
  nextAmountSort,
  countActiveFilters,
  hasActiveFilters,
  hasSummaryFilters,
  parseFilters,
  resolveRange,
  toApiFilters,
  toSearchParams,
  UNCATEGORIZED,
} from './filters.ts'

const parse = (query: string) => parseFilters(new URLSearchParams(query))

describe('parseFilters', () => {
  it('reads valid values', () => {
    expect(
      parse('range=90d&account=acc_1&category=cat-2&flow=transfer'),
    ).toEqual({
      range: '90d',
      account: 'acc_1',
      category: 'cat-2',
      flow: 'transfer',
    })
  })

  it('drops invalid values instead of using them', () => {
    expect(parse('range=forever')).toEqual({})
    expect(parse('flow=gift')).toEqual({})
    expect(parse('account=' + 'x'.repeat(65))).toEqual({})
    expect(parse('category=a%20b')).toEqual({})
    expect(parse('category=<script>')).toEqual({})
    expect(parse('account=')).toEqual({})
  })

  it('reads custom dates only for a custom range, and only real dates', () => {
    expect(parse('range=custom&from=2026-01-05&to=2026-02-10')).toEqual({
      range: 'custom',
      from: '2026-01-05',
      to: '2026-02-10',
    })
    expect(parse('range=custom&from=2026-02-30&to=nope')).toEqual({
      range: 'custom',
    })
    expect(parse('range=30d&from=2026-01-05')).toEqual({ range: '30d' })
    expect(parse('from=2026-01-05')).toEqual({})
  })

  it('accepts the uncategorized choice', () => {
    expect(parse(`category=${UNCATEGORIZED}`)).toEqual({
      category: UNCATEGORIZED,
    })
  })
})

describe('toSearchParams', () => {
  it('writes only what is set and round-trips', () => {
    const filters = parse(
      'range=custom&from=2026-01-05&to=2026-02-10&account=a1&flow=expense',
    )
    expect(parse(toSearchParams(filters).toString())).toEqual(filters)
    expect(toSearchParams({}).toString()).toBe('')
  })

  it('leaves custom dates out for a preset', () => {
    expect(
      toSearchParams({ range: '30d', from: '2026-01-05' }).toString(),
    ).toBe('range=30d')
  })

  it('knows whether any filter is active', () => {
    expect(hasActiveFilters({})).toBe(false)
    expect(hasActiveFilters({ flow: 'income' })).toBe(true)
  })
})

describe('resolveRange (today is 2026-06-15)', () => {
  const today = '2026-06-15'
  it('resolves each preset from today', () => {
    expect(resolveRange({ range: 'this-month' }, today)).toEqual({
      ok: true,
      from: '2026-06-01',
      to: today,
    })
    expect(resolveRange({ range: '30d' }, today)).toEqual({
      ok: true,
      from: '2026-05-17',
      to: today,
    })
    expect(resolveRange({ range: '90d' }, today)).toEqual({
      ok: true,
      from: '2026-03-18',
      to: today,
    })
    expect(resolveRange({ range: 'this-year' }, today)).toEqual({
      ok: true,
      from: '2026-01-01',
      to: today,
    })
  })

  it('has no dates when there is no range', () => {
    expect(resolveRange({}, today)).toEqual({ ok: true })
  })

  it('passes custom dates through, including a single end', () => {
    expect(
      resolveRange({ range: 'custom', from: '2026-01-05' }, today),
    ).toEqual({ ok: true, from: '2026-01-05', to: undefined })
  })

  it('flags a backwards custom range so it is never requested', () => {
    expect(
      resolveRange(
        { range: 'custom', from: '2026-03-01', to: '2026-02-01' },
        today,
      ),
    ).toEqual({ ok: false, reason: 'backwards' })
  })
})

describe('toApiFilters', () => {
  it('maps filters to API parameters', () => {
    expect(
      toApiFilters(
        { account: 'a1', category: 'c1', flow: 'expense' },
        { from: '2026-01-01', to: '2026-01-31' },
      ),
    ).toEqual({
      limit: PAGE_SIZE,
      from: '2026-01-01',
      to: '2026-01-31',
      accountId: 'a1',
      categoryId: 'c1',
      flowType: 'expense',
    })
  })

  it('sends uncategorized instead of a category id, never both', () => {
    const api = toApiFilters({ category: UNCATEGORIZED }, {})
    expect(api.uncategorized).toBe(true)
    expect(api.categoryId).toBeUndefined()
  })
})

describe('sort in the URL', () => {
  it('reads a non-default sort and drops newest, unknown or repeated junk', () => {
    expect(parse('sort=amount_desc')).toEqual({ sort: 'amount_desc' })
    expect(parse('sort=amount_asc&flow=income')).toEqual({
      sort: 'amount_asc',
      flow: 'income',
    })
    // The default is never stored, so "Newest first" keeps a clean URL.
    expect(parse('sort=newest')).toEqual({})
    for (const bad of [
      'sort=largest',
      'sort=AMOUNT_DESC',
      'sort=',
      'sort=<x>',
    ]) {
      expect(parse(bad)).toEqual({})
    }
  })

  it('round-trips, and writes nothing for the default', () => {
    const f = { flow: 'expense' as const, sort: 'amount_asc' as const }
    expect(toSearchParams(f).toString()).toBe('flow=expense&sort=amount_asc')
    expect(parse(toSearchParams(f).toString())).toEqual(f)
    expect(toSearchParams({}).toString()).toBe('')
  })

  it('is not a filter: not counted, not active, no summary', () => {
    const f = { sort: 'amount_desc' as const }
    expect(hasActiveFilters(f)).toBe(false)
    expect(countActiveFilters(f)).toBe(0)
    expect(hasSummaryFilters(f)).toBe(false)
    expect(countActiveFilters({ ...f, flow: 'income' })).toBe(1)
  })

  it('clearing the filters keeps the sort', () => {
    expect(
      clearedFilters({ sort: 'amount_asc', flow: 'income', account: 'a1' }),
    ).toEqual({ sort: 'amount_asc' })
    expect(clearedFilters({ flow: 'income' })).toEqual({})
  })

  it('becomes the API sort, left out for newest', () => {
    expect(toApiFilters({ sort: 'amount_desc' }, {})).toEqual({
      limit: PAGE_SIZE,
      sort: 'amount_desc',
    })
    expect(toApiFilters({}, {})).toEqual({ limit: PAGE_SIZE })
  })
})

describe('header sorting', () => {
  it('Amount cycles newest, largest, smallest, back to newest', () => {
    expect(nextAmountSort('newest')).toBe('amount_desc')
    expect(nextAmountSort('amount_desc')).toBe('amount_asc')
    expect(nextAmountSort('amount_asc')).toBe('newest')
  })

  it('names say the current order and what a click does', () => {
    expect(amountSortLabel('newest')).toBe(
      'Sort by amount. Click for largest first (money in or out).',
    )
    expect(amountSortLabel('amount_desc')).toBe(
      'Sort by amount, currently largest first. Click for smallest first.',
    )
    expect(amountSortLabel('amount_asc')).toBe(
      'Sort by amount, currently smallest first. Click for newest first.',
    )
    expect(dateSortLabel('newest')).toBe(
      'Sort by date, currently newest first.',
    )
    expect(dateSortLabel('amount_desc')).toBe(
      'Sort by date. Click for newest first.',
    )
  })
})
