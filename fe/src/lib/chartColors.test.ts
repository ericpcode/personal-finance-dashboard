import { describe, expect, it } from 'vitest'
import {
  DARK_PALETTE,
  LIGHT_PALETTE,
  type ChartPalette,
} from './chartColors.ts'

function luminance(hex: string): number {
  const channels = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const SERIES = [
  'netWorth',
  'cash',
  'investments',
  'income',
  'spending',
  'other',
] as const

describe.each([
  ['light', LIGHT_PALETTE],
  ['dark', DARK_PALETTE],
] satisfies [string, ChartPalette][])('%s palette', (_name, palette) => {
  it.each(SERIES)(
    '%s has at least 3:1 contrast with the card (graphics)',
    (key) => {
      expect(contrast(palette[key], palette.background)).toBeGreaterThanOrEqual(
        3,
      )
    },
  )

  it('text has at least 4.5:1 contrast with the card', () => {
    expect(contrast(palette.text, palette.background)).toBeGreaterThanOrEqual(
      4.5,
    )
  })

  it('the lines that share a chart are distinct colors', () => {
    const lines = new Set([palette.netWorth, palette.cash, palette.investments])
    expect(lines.size).toBe(3)
    expect(palette.income).not.toBe(palette.spending)
  })
})
