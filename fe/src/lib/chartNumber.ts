/**
 * The ONLY place a money string becomes a JavaScript number, and only to feed
 * a chart's axis. Never use the result for totals, comparisons shown to the
 * user, or display text (use formatMoney for that). ESLint bans Number(),
 * parseFloat and parseInt everywhere else in src/.
 */
export function toChartNumber(value: string): number {
  return Number(value)
}
