/**
 * Conservative transfer matching between the owner's own accounts. Pure: no
 * I/O, and the result doesn't depend on input order.
 *
 * Two legs pair when ALL of these hold:
 * - neither is pending, and neither is already in an intact pair;
 * - amounts are exactly equal and opposite in cents (and not zero);
 * - they are in different accounts;
 * - their dates are at most MAX_TRANSFER_DAYS apart;
 * - at least one leg's Plaid primary category is TRANSFER_IN, TRANSFER_OUT,
 *   or LOAN_PAYMENTS. This gate stops a refund and an unrelated purchase of
 *   the same amount from pairing.
 *
 * Matching is one-to-one, closest date first. Day gaps are tried in order
 * 0, 1, 2, 3. At a given gap, a leg that still has candidates there is
 * settled: it pairs only if it has exactly one candidate and that candidate
 * also has exactly one. Otherwise it stays unmatched for good (it is not
 * retried at a wider gap) and is counted as ambiguous. A leg whose
 * candidates were all taken at a closer gap simply has none left and moves
 * on to the next gap.
 *
 * Existing pairs are kept if still valid (two members, amounts still equal and
 * opposite, different accounts, within the window, neither pending). A pair
 * that isn't, for example because a leg was removed or changed, is broken
 * up: its remaining legs are "healed" and evaluated again like any other.
 */

export const MAX_TRANSFER_DAYS = 3
export const TRANSFER_PRIMARIES = new Set([
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'LOAN_PAYMENTS',
])

export interface TransferLeg {
  id: string
  accountId: string
  /** YYYY-MM-DD */
  date: string
  cents: number
  /** Plaid primary category, if any. */
  primary: string | null
  pending: boolean
  transferPairId: string | null
}

export interface TransferResult {
  /** Final pair id for every paired leg, kept and new. */
  pairOf: Map<string, string>
  /** New pairs formed this run. */
  created: number
  /** Legs left unmatched because the choice wasn't unique. */
  ambiguous: number
  /** Legs released from broken pairs. */
  healed: number
}

/** Days since epoch for a YYYY-MM-DD date (UTC, so no DST effects). */
export function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map((p) => Number.parseInt(p, 10))
  return Math.round(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1) / 86_400_000)
}

function isValidPair(a: TransferLeg, b: TransferLeg): boolean {
  return (
    !a.pending &&
    !b.pending &&
    a.cents !== 0 &&
    a.cents + b.cents === 0 &&
    a.accountId !== b.accountId &&
    Math.abs(dayNumber(a.date) - dayNumber(b.date)) <= MAX_TRANSFER_DAYS
  )
}

function passesGate(a: TransferLeg, b: TransferLeg): boolean {
  return (
    (a.primary !== null && TRANSFER_PRIMARIES.has(a.primary)) ||
    (b.primary !== null && TRANSFER_PRIMARIES.has(b.primary))
  )
}

export function matchTransfers(
  legs: TransferLeg[],
  newPairId: () => string,
): TransferResult {
  const result: TransferResult = {
    pairOf: new Map(),
    created: 0,
    ambiguous: 0,
    healed: 0,
  }

  // 1. Keep intact pairs; break up the rest.
  const groups = new Map<string, TransferLeg[]>()
  for (const leg of legs) {
    if (!leg.transferPairId) continue
    const group = groups.get(leg.transferPairId) ?? []
    group.push(leg)
    groups.set(leg.transferPairId, group)
  }
  const kept = new Set<string>()
  for (const [pairId, group] of groups) {
    const [a, b] = group
    if (group.length === 2 && a && b && isValidPair(a, b)) {
      result.pairOf.set(a.id, pairId)
      result.pairOf.set(b.id, pairId)
      kept.add(a.id)
      kept.add(b.id)
    } else {
      result.healed += group.length
    }
  }

  // 2. Candidate edges among free legs.
  const free = legs.filter(
    (l) => !kept.has(l.id) && !l.pending && l.cents !== 0,
  )
  const byCents = new Map<number, TransferLeg[]>()
  for (const leg of free) {
    const list = byCents.get(leg.cents) ?? []
    list.push(leg)
    byCents.set(leg.cents, list)
  }
  interface Edge {
    a: TransferLeg
    b: TransferLeg
    gap: number
  }
  const edges: Edge[] = []
  for (const a of free) {
    if (a.cents <= 0) continue // each edge once: from the positive leg
    for (const b of byCents.get(-a.cents) ?? []) {
      if (!isValidPair(a, b) || !passesGate(a, b)) continue
      edges.push({ a, b, gap: Math.abs(dayNumber(a.date) - dayNumber(b.date)) })
    }
  }

  // 3. Closest gap first; settle legs at the first gap where they have any
  //    candidate left.
  const settled = new Set<string>()
  const newPairs: [string, string][] = []
  for (let gap = 0; gap <= MAX_TRANSFER_DAYS; gap++) {
    const live = edges.filter(
      (e) => e.gap === gap && !settled.has(e.a.id) && !settled.has(e.b.id),
    )
    const degree = new Map<string, number>()
    for (const e of live) {
      degree.set(e.a.id, (degree.get(e.a.id) ?? 0) + 1)
      degree.set(e.b.id, (degree.get(e.b.id) ?? 0) + 1)
    }
    const paired = new Set<string>()
    for (const e of live) {
      if (degree.get(e.a.id) === 1 && degree.get(e.b.id) === 1) {
        newPairs.push(e.a.id < e.b.id ? [e.a.id, e.b.id] : [e.b.id, e.a.id])
        paired.add(e.a.id)
        paired.add(e.b.id)
      }
    }
    for (const id of degree.keys()) {
      settled.add(id)
      if (!paired.has(id)) result.ambiguous++
    }
  }

  // 4. Assign ids in a stable order.
  newPairs.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))
  for (const [a, b] of newPairs) {
    const pairId = newPairId()
    result.pairOf.set(a, pairId)
    result.pairOf.set(b, pairId)
    result.created++
  }
  return result
}
