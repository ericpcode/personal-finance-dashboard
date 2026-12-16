/** Plaid's security types, written for people. Unknown values show as given. */
const LABELS: Record<string, string> = {
  equity: 'Stock',
  etf: 'ETF',
  'mutual fund': 'Fund',
  'fixed income': 'Bond',
  cryptocurrency: 'Crypto',
  cash: 'Cash',
  derivative: 'Derivative',
  loan: 'Loan',
  other: 'Other',
}

export function securityTypeLabel(type: string | null): string {
  if (!type) return '—'
  return LABELS[type.toLowerCase()] ?? type
}
