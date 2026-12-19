import { describe, expect, it } from 'vitest'
import type { Holdings } from '@/api/schemas.ts'
import { securityTypeLabel } from './securityType.ts'
import {
  positionName,
  positionTicker,
  selectTopHoldings,
  type Position,
} from './topHoldings.ts'

const pos = (
  symbol: string,
  market_value: string | null,
  extra: Partial<Position> = {},
): Position => ({
  symbol,
  security_name: `${symbol} Name`,
  security_type: 'equity',
  quantity: '1.00000000',
  price: market_value === null ? null : '1.00000000',
  market_value,
  cost_basis: null,
  price_as_of: null,
  ...extra,
})
const account = (
  id: string,
  positions: Position[],
): Holdings['accounts'][number] => ({
  account_id: id,
  account_name: `Account ${id}`,
  institution: 'Test Bank',
  account_type: 'brokerage',
  as_of: '2026-06-15',
  synced_at: '2026-06-15T10:05:00.000Z',
  prices_as_of: null,
  total_market_value: '0.00',
  unpriced: 0,
  positions,
})
const label = (a: { account_name: string }) => a.account_name

describe('selectTopHoldings', () => {
  it('ranks across accounts by comparing the strings, biggest first', () => {
    const top = selectTopHoldings(
      [
        account('1', [pos('SMALL', '9.99'), pos('MID', '100.50')]),
        account('2', [pos('BIG', '10000.00'), pos('TIE', '100.5')]),
      ],
      label,
    )
    expect(top.rows.map((r) => r.label)).toEqual(['BIG', 'MID', 'TIE', 'SMALL'])
    // MID and TIE are the same number: the API's order is kept.
    expect(top.rows[0].marketValue).toBe('10000.00')
  })

  it('shows 10 at most and counts what is left out, with no sum', () => {
    const many = Array.from({ length: 13 }, (_, i) =>
      pos(`S${i}`, `${100 + i}.00`),
    )
    const top = selectTopHoldings([account('1', many)], label)
    expect(top.rows).toHaveLength(10)
    expect(top.priced).toBe(13)
    expect(top.hidden).toBe(3)
    expect(top.rows[0].label).toBe('S12')
    expect(Object.keys(top).sort()).toEqual([
      'hidden',
      'priced',
      'rows',
      'unpriced',
    ])
  })

  it('exactly 10 hides nothing', () => {
    const ten = Array.from({ length: 10 }, (_, i) =>
      pos(`S${i}`, `${i + 1}.00`),
    )
    const top = selectTopHoldings([account('1', ten)], label)
    expect(top.hidden).toBe(0)
  })

  it('leaves out positions with no market value and counts them', () => {
    const top = selectTopHoldings(
      [account('1', [pos('A', '5.00'), pos('B', null), pos('C', null)])],
      label,
    )
    expect(top.rows.map((r) => r.label)).toEqual(['A'])
    expect(top.unpriced).toBe(2)
    expect(top.priced).toBe(1)
  })

  it('names the account when the same ticker repeats', () => {
    const top = selectTopHoldings(
      [
        account('1', [pos('SAME', '50.00'), pos('ONLY', '40.00')]),
        account('2', [pos('SAME', '60.00')]),
      ],
      label,
    )
    expect(top.rows.map((r) => r.label)).toEqual([
      'SAME (Account 2)',
      'SAME (Account 1)',
      'ONLY',
    ])
  })

  it('handles no positions', () => {
    expect(selectTopHoldings([], label)).toEqual({
      rows: [],
      priced: 0,
      hidden: 0,
      unpriced: 0,
    })
  })

  it('ranks very large and very precise values exactly', () => {
    const top = selectTopHoldings(
      [
        account('1', [
          pos('A', '9007199254740992.00'),
          pos('B', '9007199254740993.00'),
        ]),
      ],
      label,
    )
    expect(top.rows.map((r) => r.label)).toEqual(['B', 'A'])
  })
})

describe('names', () => {
  it('uses the security name, else the ticker', () => {
    expect(positionName(pos('AAA', '1.00'))).toBe('AAA Name')
    expect(positionName(pos('AAA', '1.00', { security_name: null }))).toBe(
      'AAA',
    )
    expect(positionName(pos('AAA', '1.00', { security_name: '  ' }))).toBe(
      'AAA',
    )
  })

  it('never shows an ID: symbol', () => {
    const p = pos('ID:abc123', '1.00', { security_name: null })
    expect(positionName(p)).toBe('Unnamed security')
    expect(positionTicker(p)).toBeNull()
    expect(positionTicker(pos('ID:abc123', '1.00'))).toBeNull()
  })

  it('shows the ticker only when it adds something', () => {
    expect(positionTicker(pos('AAA', '1.00'))).toBe('AAA')
    expect(
      positionTicker(pos('AAA', '1.00', { security_name: 'AAA' })),
    ).toBeNull()
  })
})

describe('securityTypeLabel', () => {
  it('maps known types and passes unknown ones through', () => {
    expect(securityTypeLabel('equity')).toBe('Stock')
    expect(securityTypeLabel('mutual fund')).toBe('Fund')
    expect(securityTypeLabel('cryptocurrency')).toBe('Crypto')
    expect(securityTypeLabel('Brand New Type')).toBe('Brand New Type')
    expect(securityTypeLabel(null)).toBe('—')
  })
})
