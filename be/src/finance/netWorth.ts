/**
 * Net worth buckets. Pure, no I/O: queries fetch per-account balances and
 * this decides where each belongs and adds them up (in integer cents, never
 * floats).
 *
 * Mapping from account_type:
 *   cash         checking, savings
 *   investments  brokerage, retirement, crypto
 *   credit_debt  credit, loan (balances are stored negative)
 *   excluded     other (listed, never counted: its sign and meaning are unknown)
 *
 * Investment accounts use their latest balance snapshot, which already
 * includes the account's cash. Holdings market value is shown beside it for
 * information and is never added, or cash would count twice.
 */
import { centsToMoneyString, moneyToCents } from './money.js'

export type NetWorthBucket = 'cash' | 'investments' | 'credit_debt' | 'excluded'

export function bucketForAccountType(type: string): NetWorthBucket {
  switch (type) {
    case 'checking':
    case 'savings':
      return 'cash'
    case 'brokerage':
    case 'retirement':
    case 'crypto':
      return 'investments'
    case 'credit':
    case 'loan':
      return 'credit_debt'
    default:
      return 'excluded'
  }
}

export interface NetWorthTotals {
  cash: string
  investments: string
  total_assets: string
  credit_debt: string
  net_worth: string
  liquid: string
}

/** Sum money strings by bucket and derive the totals. */
export function totalsFromBalances(
  items: { type: string; balance: string | null }[],
): NetWorthTotals {
  let cash = 0
  let investments = 0
  let creditDebt = 0
  for (const { type, balance } of items) {
    if (balance === null) continue
    const cents = moneyToCents(balance)
    switch (bucketForAccountType(type)) {
      case 'cash':
        cash += cents
        break
      case 'investments':
        investments += cents
        break
      case 'credit_debt':
        creditDebt += cents
        break
      default:
        break
    }
  }
  const totalAssets = cash + investments
  return {
    cash: centsToMoneyString(cash),
    investments: centsToMoneyString(investments),
    total_assets: centsToMoneyString(totalAssets),
    credit_debt: centsToMoneyString(creditDebt),
    net_worth: centsToMoneyString(totalAssets + creditDebt),
    liquid: centsToMoneyString(cash + creditDebt),
  }
}
