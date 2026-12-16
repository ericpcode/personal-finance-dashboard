import { describe, expect, it } from 'vitest'
import { categoryRow } from '@/test/fixtures.ts'
import { selectTopCategories } from './topCategories.ts'

const many = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    categoryRow(`Cat${i + 1}`, `-${(count - i) * 10}.00`, 1),
  )

describe('selectTopCategories', () => {
  it('returns the categories as they are when there are 8 or fewer, with no Other', () => {
    const rows = selectTopCategories(many(8))
    expect(rows).toHaveLength(8)
    expect(rows.some((r) => r.kind === 'other')).toBe(false)
  })

  it('keeps the top 8 in the API order and adds one exact Other row', () => {
    // 10 categories: -100, -90, ... -10. Ranks 9 and 10 are -20.00 and -10.00.
    const rows = selectTopCategories(many(10))
    expect(rows.map((r) => r.name).slice(0, 8)).toEqual([
      'Cat1',
      'Cat2',
      'Cat3',
      'Cat4',
      'Cat5',
      'Cat6',
      'Cat7',
      'Cat8',
    ])
    expect(rows).toHaveLength(9)
    expect(rows[8]).toMatchObject({
      kind: 'other',
      name: 'Other (2 categories)',
      amount: '-30.00',
      transactions: 2,
    })
  })

  it('sums Other exactly (no float error)', () => {
    const rows = selectTopCategories([
      ...many(8),
      categoryRow('Tiny A', '-0.10'),
      categoryRow('Tiny B', '-0.20'),
    ])
    expect(rows.at(-1)).toMatchObject({ kind: 'other', amount: '-0.30' })
  })

  it('names a single leftover category in the singular', () => {
    expect(selectTopCategories(many(9)).at(-1)?.name).toBe('Other (1 category)')
  })

  it('leaves out categories with no net spend, from the top rows and from Other', () => {
    const rows = selectTopCategories([
      categoryRow('Groceries', '-100.00'),
      categoryRow('Returns', '40.00'), // refunds exceeded spending
      categoryRow('Even', '0.00'),
      categoryRow('NegZero', '-0.00'),
      categoryRow('Dining', '-50.00'),
    ])
    expect(rows.map((r) => r.name)).toEqual(['Groceries', 'Dining'])
  })

  it('does not let a net-refund category into Other or change its total', () => {
    const rows = selectTopCategories([
      ...many(8),
      categoryRow('Small', '-5.00'),
      categoryRow('Refunded', '500.00'),
    ])
    expect(rows.at(-1)).toMatchObject({
      kind: 'other',
      amount: '-5.00',
      name: 'Other (1 category)',
    })
  })

  it('returns nothing when nothing has net spend', () => {
    expect(selectTopCategories([categoryRow('Returns', '40.00')])).toEqual([])
    expect(selectTopCategories([])).toEqual([])
  })

  it('shows Uncategorized as its own clearly labeled row', () => {
    const rows = selectTopCategories([
      categoryRow('Housing', '-1000.00'),
      categoryRow('Whatever the API calls it', '-250.00', 2, null),
    ])
    expect(rows[1]).toMatchObject({
      name: 'Uncategorized',
      kind: 'uncategorized',
      amount: '-250.00',
      transactions: 2,
    })
  })

  it('never hides Uncategorized inside Other: it takes the last top slot', () => {
    const rows = selectTopCategories([
      ...many(9), // Cat1..Cat9
      categoryRow('Uncategorized', '-5.00', 3, null), // 10th by spend
    ])
    const names = rows.map((r) => r.name)
    expect(names).toContain('Uncategorized')
    expect(rows.filter((r) => r.kind === 'uncategorized')).toHaveLength(1)
    // Rank 8 (Cat8) was bumped into Other; Other is the exact sum of Cat8 + Cat9.
    expect(names).not.toContain('Cat8')
    expect(rows.at(-1)).toMatchObject({
      kind: 'other',
      name: 'Other (2 categories)',
      amount: '-30.00',
    })
    // Nothing is counted twice or dropped: 8 top rows + Other.
    expect(rows).toHaveLength(9)
  })

  it('does not show Uncategorized if it has no net spend', () => {
    const rows = selectTopCategories([
      categoryRow('Housing', '-1000.00'),
      categoryRow('Uncategorized', '12.00', 1, null),
    ])
    expect(rows.map((r) => r.name)).toEqual(['Housing'])
  })
})
