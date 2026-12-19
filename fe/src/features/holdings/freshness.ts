/**
 * The account's freshness label: the institution's price time when every
 * priced position has one, otherwise when the sync last wrote the holdings.
 * The two read differently so it is clear which one is shown.
 */
export function freshness(account: {
  synced_at: string
  prices_as_of: string | null
}): { label: 'Prices as of' | 'Last synced'; value: string } {
  return account.prices_as_of === null
    ? { label: 'Last synced', value: account.synced_at }
    : { label: 'Prices as of', value: account.prices_as_of }
}

/**
 * True when the priced positions don't all share one price time (for
 * example crypto priced intraday next to stocks with no time), so each row
 * shows its own.
 */
export function pricesDiffer(
  positions: { price: string | null; price_as_of: string | null }[],
): boolean {
  const times = new Set(
    positions.filter((p) => p.price !== null).map((p) => p.price_as_of),
  )
  return times.size > 1
}
