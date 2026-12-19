/**
 * Shares of a total, as percentages with one decimal that always add up to
 * exactly 100.0. Exact integer math from money strings, no floats.
 *
 * This is the second documented exception to "the frontend does no money
 * math" (the first is sumMoney in money.ts). Amounts are parsed from their
 * strings into BigInt cents; nothing is converted with Number() or
 * parseFloat().
 *
 * Rounding rule (largest remainder, in tenths of a percent):
 *   1. units_i = floor(cents_i * 1000 / total), the exact share rounded down
 *      to a tenth of a percent (10 basis points); remainder_i is what was cut.
 *   2. The units still missing from 1000 (always fewer than the slices) go,
 *      one each, to the largest remainders. Ties go to the larger amount,
 *      then to the earlier slice, so the result is deterministic.
 * A slice that is not zero but gets 0 units shows as "<0.1%".
 */

export interface AllocationInput {
  key: string
  label: string
  /** A money string such as "1234.50" (negative allowed, so it can be refused). */
  amount: string
}

export interface AllocationSlice extends AllocationInput {
  /** Tenths of a percent; every slice's units add up to exactly 1000. */
  units: bigint
  /** "33.3%", "0.0%" for a zero amount, "<0.1%" for a tiny non-zero one. */
  percent: string
}

export type Allocation =
  | { kind: 'ok'; slices: AllocationSlice[] }
  /** A negative amount cannot be a share of a whole; all zero has no shares. */
  | { kind: 'empty'; reason: 'negative' | 'zero' }

const MONEY = /^(-)?(\d+)(?:\.(\d{1,2}))?$/

/** A money string as integer cents. Throws on anything that is not money. */
export function centsOf(amount: string): bigint {
  const match = MONEY.exec(amount.trim())
  if (!match) throw new Error('allocation: not a money string')
  const [, sign, whole, fraction = ''] = match
  const cents = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2))
  return sign ? -cents : cents
}

/**
 * Tenths of a percent for each amount (in cents, none negative, total above
 * zero), summing to exactly 1000. See the rounding rule above.
 */
export function shareUnits(cents: readonly bigint[]): bigint[] {
  const total = cents.reduce((sum, c) => sum + c, 0n)
  if (total <= 0n || cents.some((c) => c < 0n)) {
    throw new Error('allocation: needs non-negative amounts and a total')
  }
  const exact = cents.map((c) => c * 1000n)
  const result = exact.map((e) => e / total)
  const remainder = exact.map((e, i) => e - result[i]! * total)
  let missing = 1000n - result.reduce((sum, u) => sum + u, 0n)
  const order = cents
    .map((_, i) => i)
    .sort((a, b) => {
      if (remainder[a] !== remainder[b]) {
        return remainder[a]! > remainder[b]! ? -1 : 1
      }
      if (cents[a] !== cents[b]) return cents[a]! > cents[b]! ? -1 : 1
      return a - b
    })
  for (const i of order) {
    if (missing <= 0n) break
    result[i]! += 1n
    missing -= 1n
  }
  return result
}

/** Tenths of a percent as text: 333 -> "33.3%". A non-zero amount at 0 -> "<0.1%". */
export function percentText(units: bigint, cents: bigint): string {
  if (units === 0n) return cents === 0n ? '0.0%' : '<0.1%'
  return `${units / 10n}.${units % 10n}%`
}

/** Split a set of amounts into shares, or say why that cannot be done. */
export function allocate(inputs: readonly AllocationInput[]): Allocation {
  const cents = inputs.map((i) => centsOf(i.amount))
  if (cents.some((c) => c < 0n)) return { kind: 'empty', reason: 'negative' }
  if (cents.every((c) => c === 0n)) return { kind: 'empty', reason: 'zero' }
  const units = shareUnits(cents)
  return {
    kind: 'ok',
    slices: inputs.map((input, i) => ({
      ...input,
      units: units[i]!,
      percent: percentText(units[i]!, cents[i]!),
    })),
  }
}
