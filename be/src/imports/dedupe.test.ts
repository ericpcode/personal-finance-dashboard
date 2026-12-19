import { describe, expect, it } from 'vitest'
import { dedupeKey, dedupeKeys, normalizeDescription } from './dedupe.js'

const A = '00000000-0000-4000-8000-000000000001'
const B = '00000000-0000-4000-8000-000000000002'

describe('normalizeDescription', () => {
  it('trims, collapses white space and upper-cases', () => {
    expect(normalizeDescription('  acme   Coffee\t shop ')).toBe(
      'ACME COFFEE SHOP',
    )
  })
})

describe('dedupeKey', () => {
  it('is deterministic, with a version prefix and a hash only', () => {
    const k = dedupeKey(A, '2026-03-02', -450, 'Acme Coffee', 0)
    expect(k).toBe(dedupeKey(A, '2026-03-02', -450, 'Acme Coffee', 0))
    expect(k).toMatch(/^csv:v1:[0-9a-f]{64}$/)
    expect(k).not.toContain('ACME')
    expect(k).not.toContain('450')
  })

  it('ignores case and spacing in the description', () => {
    expect(dedupeKey(A, '2026-03-02', -450, ' acme  coffee', 0)).toBe(
      dedupeKey(A, '2026-03-02', -450, 'ACME COFFEE', 0),
    )
  })

  it('changes with any part', () => {
    const base = dedupeKey(A, '2026-03-02', -450, 'ACME', 0)
    expect(dedupeKey(B, '2026-03-02', -450, 'ACME', 0)).not.toBe(base)
    expect(dedupeKey(A, '2026-03-03', -450, 'ACME', 0)).not.toBe(base)
    expect(dedupeKey(A, '2026-03-02', -451, 'ACME', 0)).not.toBe(base)
    expect(dedupeKey(A, '2026-03-02', 450, 'ACME', 0)).not.toBe(base)
    expect(dedupeKey(A, '2026-03-02', -450, 'ACME 2', 0)).not.toBe(base)
    expect(dedupeKey(A, '2026-03-02', -450, 'ACME', 1)).not.toBe(base)
  })

  it('does not confuse parts that run together', () => {
    expect(dedupeKey(A, '2026-03-02', -45, '0 ACME', 0)).not.toBe(
      dedupeKey(A, '2026-03-02', -450, 'ACME', 0),
    )
  })
})

describe('dedupeKeys', () => {
  const r = (date: string, cents: number, description: string) => ({
    date,
    cents,
    description,
  })

  it('gives identical rows an occurrence index, in file order', () => {
    const keys = dedupeKeys(A, [
      r('2026-03-02', -450, 'ACME'),
      r('2026-03-02', -450, 'acme'),
      r('2026-03-02', -450, 'ACME'),
      r('2026-03-03', -450, 'ACME'),
    ])
    expect(new Set(keys).size).toBe(4)
    expect(keys[0]).toBe(dedupeKey(A, '2026-03-02', -450, 'ACME', 0))
    expect(keys[1]).toBe(dedupeKey(A, '2026-03-02', -450, 'ACME', 1))
    expect(keys[2]).toBe(dedupeKey(A, '2026-03-02', -450, 'ACME', 2))
    expect(keys[3]).toBe(dedupeKey(A, '2026-03-03', -450, 'ACME', 0))
  })

  it('is the same on every run of the same file', () => {
    const rows = [r('2026-03-02', -450, 'ACME'), r('2026-03-02', -450, 'ACME')]
    expect(dedupeKeys(A, rows)).toEqual(dedupeKeys(A, rows))
  })
})
