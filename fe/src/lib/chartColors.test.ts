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
  'retirement',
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

// The allocation donut shows these four side by side.
const SLICES = ['cash', 'investments', 'retirement', 'other'] as const

function rgb(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
}
const toLinear = (v: number) =>
  v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
const toSrgb = (v: number) =>
  v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055

// Color-blind simulation (Machado et al. 2009, full severity), in linear RGB.
const SIM: Record<string, number[][]> = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
}

function simulate(hex: string, kind: string | null): number[] {
  const c = rgb(hex)
  if (kind === null) return c
  const lin = c.map(toLinear)
  return SIM[kind].map((row) =>
    toSrgb(
      Math.min(
        1,
        Math.max(0, row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2]),
      ),
    ),
  )
}

function lab(c: number[]): number[] {
  const [r, g, b] = c.map(toLinear)
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047)
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b)
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

const distance = (a: string, b: string, kind: string | null) => {
  const [p, q] = [lab(simulate(a, kind)), lab(simulate(b, kind))]
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

describe.each([
  ['light', LIGHT_PALETTE],
  ['dark', DARK_PALETTE],
] satisfies [string, ChartPalette][])(
  '%s retirement color',
  (_name, palette) => {
    it('has at least 4.5:1 contrast with the card', () => {
      expect(
        contrast(palette.retirement, palette.background),
      ).toBeGreaterThanOrEqual(4.5)
    })

    it('is distinct from the other slices, also for color-blind viewers', () => {
      for (const kind of [null, ...Object.keys(SIM)]) {
        for (const other of SLICES.filter((k) => k !== 'retirement')) {
          expect(
            distance(palette.retirement, palette[other], kind),
            `${kind ?? 'normal vision'}: retirement vs ${other}`,
          ).toBeGreaterThanOrEqual(20)
        }
      }
    })

    it('every slice color is a different color', () => {
      expect(new Set(SLICES.map((k) => palette[k])).size).toBe(SLICES.length)
    })
  },
)
