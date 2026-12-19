/**
 * Chart colors: one fixed color per series, the same in every chart, derived
 * from the Okabe-Ito colorblind-safe palette and tuned so each color is at
 * least 4.5:1 against the card background in both themes (graphics need 3:1;
 * chartColors.test.ts enforces this; retirement is held to 4.5:1 and checked
 * against color-blind simulations). Color is never the only cue: investments
 * is dashed with square markers, expenses bars are striped, and values are
 * labeled directly.
 */
export type ChartPalette = {
  netWorth: string
  cash: string
  investments: string
  /** Retirement accounts, in the allocation donut. */
  retirement: string
  income: string
  spending: string
  other: string
  text: string
  grid: string
  /** Card background the colors were checked against. */
  background: string
}

// Keep `background` in step with --card in src/index.css.
export const LIGHT_PALETTE: ChartPalette = {
  netWorth: '#0072B2',
  cash: '#00875F',
  investments: '#A8447F',
  retirement: '#8A6A00',
  income: '#00875F',
  spending: '#C75000',
  other: '#6B7280',
  text: '#525252',
  grid: '#E5E5E5',
  background: '#FFFFFF',
}

export const DARK_PALETTE: ChartPalette = {
  netWorth: '#56B4E9',
  cash: '#2FCB9D',
  investments: '#E69FCB',
  retirement: '#F0E442',
  income: '#2FCB9D',
  spending: '#F29A3A',
  other: '#9CA3AF',
  text: '#B8B8B8',
  grid: '#3A3A3A',
  background: '#1A1A1A',
}

export function paletteFor(theme: 'light' | 'dark'): ChartPalette {
  return theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE
}
