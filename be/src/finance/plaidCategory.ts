/**
 * transactions.plaid_category holds Plaid's personal finance category as
 * "PRIMARY > DETAILED" (see plaid/mapping.ts).
 */
export interface PlaidCategoryParts {
  primary: string
  detailed: string | null
}

export function parsePlaidCategory(
  value: string | null | undefined,
): PlaidCategoryParts | null {
  if (!value) return null
  const [primary, detailed] = value.split(' > ').map((p) => p.trim())
  if (!primary) return null
  return { primary, detailed: detailed || null }
}
