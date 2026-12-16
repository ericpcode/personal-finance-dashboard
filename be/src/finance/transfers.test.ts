import { describe, expect, it } from 'vitest'
import { matchTransfers, type TransferLeg } from './transfers.js'

function leg(
  id: string,
  accountId: string,
  date: string,
  cents: number,
  primary: string | null = 'TRANSFER_OUT',
  extra: Partial<TransferLeg> = {},
): TransferLeg {
  return {
    id,
    accountId,
    date,
    cents,
    primary,
    pending: false,
    transferPairId: null,
    ...extra,
  }
}

function ids() {
  let n = 0
  return () => `pair-${++n}`
}

describe('matchTransfers', () => {
  it('pairs a credit card payment with the card credit', () => {
    const r = matchTransfers(
      [
        leg('chk', 'checking', '2026-03-01', -50000, 'LOAN_PAYMENTS'),
        leg('card', 'card', '2026-03-03', 50000, 'TRANSFER_IN'),
      ],
      ids(),
    )
    expect(r.created).toBe(1)
    expect(r.pairOf.get('chk')).toBe('pair-1')
    expect(r.pairOf.get('card')).toBe('pair-1')
    expect(r.ambiguous).toBe(0)
  })

  it('pairs a transfer between two accounts when only one leg is tagged', () => {
    const r = matchTransfers(
      [
        leg('out', 'checking', '2026-03-01', -12345, 'TRANSFER_OUT'),
        leg('in', 'savings', '2026-03-01', 12345, null),
      ],
      ids(),
    )
    expect(r.created).toBe(1)
  })

  it('category gate: a refund and an unrelated purchase never pair', () => {
    const r = matchTransfers(
      [
        leg('refund', 'card', '2026-03-01', 2599, 'GENERAL_MERCHANDISE'),
        leg('buy', 'checking', '2026-03-02', -2599, 'FOOD_AND_DRINK'),
      ],
      ids(),
    )
    expect(r.created).toBe(0)
    expect(r.pairOf.size).toBe(0)
    expect(r.ambiguous).toBe(0)
  })

  it('needs exact cents, different accounts, and at most 3 days', () => {
    const r = matchTransfers(
      [
        leg('a', 'x', '2026-03-01', -1000),
        leg('b', 'y', '2026-03-01', 1001),
        leg('c', 'x', '2026-03-01', 1000), // same account as a
        leg('d', 'y', '2026-03-05', 1000), // 4 days from a
      ],
      ids(),
    )
    expect(r.created).toBe(0)
  })

  it('excludes pending legs', () => {
    const r = matchTransfers(
      [
        leg('a', 'x', '2026-03-01', -1000),
        leg('b', 'y', '2026-03-01', 1000, null, { pending: true }),
      ],
      ids(),
    )
    expect(r.created).toBe(0)
  })

  it('leaves equally good candidates unmatched and counts them', () => {
    const r = matchTransfers(
      [
        leg('out', 'x', '2026-03-02', -1000),
        leg('in1', 'y', '2026-03-01', 1000),
        leg('in2', 'z', '2026-03-03', 1000),
      ],
      ids(),
    )
    expect(r.created).toBe(0)
    // out has two candidates one day away; each of them has one (out).
    expect(r.ambiguous).toBe(3)
    expect(r.pairOf.size).toBe(0)
  })

  it('matches one-to-one, closest date first', () => {
    const r = matchTransfers(
      [
        leg('out1', 'x', '2026-03-01', -1000),
        leg('out2', 'x', '2026-03-05', -1000),
        leg('in1', 'y', '2026-03-02', 1000),
        leg('in2', 'y', '2026-03-05', 1000),
      ],
      ids(),
    )
    expect(r.created).toBe(2)
    expect(r.pairOf.get('out2')).toBe(r.pairOf.get('in2'))
    expect(r.pairOf.get('out1')).toBe(r.pairOf.get('in1'))
    expect(r.ambiguous).toBe(0)
  })

  it('does not fall back to a wider gap for an ambiguous leg', () => {
    const r = matchTransfers(
      [
        leg('out', 'x', '2026-03-02', -1000),
        leg('in1', 'y', '2026-03-02', 1000),
        leg('in2', 'z', '2026-03-02', 1000),
        // A unique, but worse, candidate.
        leg('in3', 'w', '2026-03-04', 1000),
      ],
      ids(),
    )
    expect(r.created).toBe(0)
    expect(r.pairOf.size).toBe(0)
  })

  it('is independent of input order', () => {
    const legs = [
      leg('a', 'x', '2026-03-01', -1000),
      leg('b', 'y', '2026-03-02', 1000),
      leg('c', 'x', '2026-03-10', -2000, 'LOAN_PAYMENTS'),
      leg('d', 'z', '2026-03-10', 2000, null),
    ]
    const one = matchTransfers(legs, ids())
    const two = matchTransfers([...legs].reverse(), ids())
    expect([...two.pairOf].sort()).toEqual([...one.pairOf].sort())
  })

  it('keeps intact pairs and heals broken ones', () => {
    const r = matchTransfers(
      [
        // Intact.
        leg('a', 'x', '2026-03-01', -1000, 'TRANSFER_OUT', {
          transferPairId: 'old-1',
        }),
        leg('b', 'y', '2026-03-01', 1000, null, { transferPairId: 'old-1' }),
        // Partner removed: one member left.
        leg('c', 'x', '2026-03-05', -700, 'TRANSFER_OUT', {
          transferPairId: 'old-2',
        }),
        // Partner's amount changed: no longer opposite.
        leg('d', 'x', '2026-03-07', -300, 'TRANSFER_OUT', {
          transferPairId: 'old-3',
        }),
        leg('e', 'y', '2026-03-07', 301, null, { transferPairId: 'old-3' }),
        // A new partner for c shows up.
        leg('f', 'z', '2026-03-06', 700, null),
      ],
      ids(),
    )
    expect(r.pairOf.get('a')).toBe('old-1')
    expect(r.pairOf.get('b')).toBe('old-1')
    expect(r.healed).toBe(3)
    // c is re-evaluated and pairs with its new partner.
    expect(r.pairOf.get('c')).toBe('pair-1')
    expect(r.pairOf.get('f')).toBe('pair-1')
    expect(r.pairOf.has('d')).toBe(false)
    expect(r.pairOf.has('e')).toBe(false)
  })
})
