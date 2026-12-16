import { describe, expect, it } from 'vitest'
import { categoryRow } from '@/test/fixtures.ts'
import {
  countNetRefundRows,
  parentsWithChildren,
  selectChildRows,
  selectSpendingRows,
} from './rows.ts'

const detail = (
  name: string,
  amount: string,
  id: string | null,
  parentId: string | null,
  parentName: string | null = parentId ? 'Parent' : null,
) => ({
  ...categoryRow(name, amount, 2, id),
  parent_id: parentId,
  parent_name: parentName,
})

describe('selectSpendingRows', () => {
  it('keeps the API order and shows every category (no cap, no Other)', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      categoryRow(`Cat ${i}`, `-${100 - i}.00`),
    )
    const rows = selectSpendingRows(many)
    expect(rows).toHaveLength(12)
    expect(rows.map((r) => r.name)).toEqual(many.map((c) => c.name))
    expect(rows.every((r) => r.kind === 'category')).toBe(true)
  })

  it('leaves out categories with no net spend, and counts them', () => {
    const cats = [
      categoryRow('Housing', '-1000.00'),
      categoryRow('Returns', '40.00'),
      categoryRow('Even', '0.00'),
    ]
    expect(selectSpendingRows(cats).map((r) => r.name)).toEqual(['Housing'])
    expect(countNetRefundRows(cats)).toBe(2)
  })

  it('shows Uncategorized as its own labeled row, with a null id', () => {
    const rows = selectSpendingRows([
      categoryRow('Housing', '-1000.00'),
      categoryRow('Whatever the API calls it', '-250.00', 2, null),
    ])
    expect(rows[1]).toMatchObject({
      id: null,
      name: 'Uncategorized',
      kind: 'uncategorized',
      amount: '-250.00',
    })
  })

  it('returns nothing for no spending', () => {
    expect(selectSpendingRows([])).toEqual([])
    expect(selectSpendingRows([categoryRow('Returns', '5.00')])).toEqual([])
  })
})

describe('drill-down rows', () => {
  const detailed = [
    detail('Rent', '-1500.00', 'rent', 'housing'),
    detail('Housing', '-100.00', 'housing', null, null),
    detail('Groceries', '-500.00', 'groc', 'food'),
    detail('Utilities', '-210.00', 'util', 'housing'),
    detail('Refunded', '30.00', 'ref', 'housing'),
    detail('Uncategorized', '-40.00', null, null, null),
  ]

  it('finds which parents have subcategories', () => {
    expect([...parentsWithChildren(detailed)].sort()).toEqual([
      'food',
      'housing',
    ])
    expect(parentsWithChildren([]).size).toBe(0)
  })

  it('selects only that parent: children plus its own spending, in API order', () => {
    const rows = selectChildRows(detailed, 'housing', 'Housing')
    expect(rows.map((r) => r.name)).toEqual([
      'Rent',
      'Housing (no subcategory)',
      'Utilities',
    ])
    expect(rows.map((r) => r.direct ?? false)).toEqual([false, true, false])
    expect(rows.map((r) => r.id)).toEqual(['rent', 'housing', 'util'])
  })

  it('leaves out subcategories with no net spend', () => {
    expect(
      selectChildRows(detailed, 'housing', 'Housing').some(
        (r) => r.name === 'Refunded',
      ),
    ).toBe(false)
  })

  it('is empty for a parent with nothing under it', () => {
    expect(selectChildRows(detailed, 'other', 'Other')).toEqual([])
  })
})
