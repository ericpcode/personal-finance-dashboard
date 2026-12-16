/**
 * The ONLY place a money string becomes a JavaScript number, and only to feed
 * a chart's axis. Never use the result for totals, comparisons shown to the
 * user, or display text (use formatMoney for that). ESLint bans Number(),
 * parseFloat and parseInt everywhere else in src/.
 */
export function toChartNumber(value: string): number {
  return Number(value)
}

/**
 * Axis tick text for a chart: "$12k", "$1.5M". ECharts picks tick positions
 * as numbers, so these labels are necessarily computed; they are a rough
 * guide only. Every exact amount (tooltips, end labels, data tables) is
 * formatted from the original strings with formatMoney.
 */
export function compactAxisLabel(value: number): string {
  const sign = value < 0 ? '-' : ''
  const abs = Math.abs(value)
  if (abs >= 1_000_000) return `${sign}$${trim(abs / 1_000_000)}M`
  if (abs >= 1_000) return `${sign}$${trim(abs / 1_000)}k`
  return `${sign}$${Math.round(abs)}`
}

function trim(n: number): string {
  return n.toFixed(1).replace(/\.0$/, '')
}
