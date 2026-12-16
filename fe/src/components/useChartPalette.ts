import { paletteFor, type ChartPalette } from '@/lib/chartColors.ts'
import { useTheme } from '@/theme/ThemeProvider.tsx'

/** The chart colors for the current light or dark theme. */
export function useChartPalette(): ChartPalette {
  return paletteFor(useTheme().resolved)
}
