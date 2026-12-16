import { describe, expect, it } from 'vitest'
import {
  PAGE_SIZE,
  hasActiveFilters,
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
