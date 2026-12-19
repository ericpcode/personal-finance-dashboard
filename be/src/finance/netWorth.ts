/**
 * Net worth buckets. Pure, no I/O: queries fetch per-account balances and
 * this decides where each belongs and adds them up (in integer cents, never
 * floats).
 *
 * Mapping from account_type:
 *   cash         checking, savings
 *   investments  brokerage, crypto, retirement, investment_other
 *   credit_debt  credit, loan (balances are stored negative)
 *   excluded     other (listed, never counted: its sign and meaning are unknown)
 *
 * Investments are split three ways (investmentClassForAccountType), and the
 * parts always add up to the investments total, to the cent:
 *   liquid       brokerage, crypto (can be sold, but are not cash)
 *   retirement   retirement
 *   other        investment_other (HSA, 529, annuities, unknown subtypes, ...)
 * Plaid's subtype decides which (src/plaid/mapping.ts); only the resulting
 * account type is stored.
 *
 * Investment accounts use their latest balance snapshot, which already
 * includes the account's cash. Holdings market value is shown beside it for
 * information and is never added, or cash would count twice.
 */
import { centsToMoneyString, moneyToCents } from './money.js'

export type NetWorthBucket = 'cash' | 'investments' | 'credit_debt' | 'excluded'

export type InvestmentClass = 'liquid' | 'retirement' | 'other'

export function bucketForAccountType(type: string): NetWorthBucket {
  switch (type) {
    case 'checking':
    case 'savings':
      return 'cash'
    case 'brokerage':
    case 'retirement':
    case 'crypto':
    case 'investment_other':
      return 'investments'
    case 'credit':
    case 'loan':
      return 'credit_debt'
    default:
      return 'excluded'
  }
}

/** Which part of the investments an account type belongs to; null if none. */
export function investmentClassForAccountType(
  type: string,
): InvestmentClass | null {
  switch (type) {
    case 'brokerage':
    case 'crypto':
      return 'liquid'
    case 'retirement':
      return 'retirement'
    case 'investment_other':
      return 'other'
    default:
      return null
  }
}

export interface NetWorthTotals {
  cash: string
  /** All investments: investments_liquid + investments_retirement + investments_other. */
  investments: string
  /** Brokerage and crypto. Can be sold, but is not the same as cash. */
  investments_liquid: string
  investments_retirement: string
  /** HSA, 529, annuities, and any subtype that is not recognised. */
  investments_other: string
  /** cash + investments_liquid (no debt taken off; see `liquid`). */
  liquid_assets: string
  total_assets: string
  credit_debt: string
  net_worth: string
  /** cash + credit_debt: cash after debt. Kept as it always was. */
  liquid: string
}

/** Sum money strings by bucket and derive the totals. */
export function totalsFromBalances(
  items: { type: string; balance: string | null }[],
): NetWorthTotals {
  let cash = 0
  let investmentsLiquid = 0
  let investmentsRetirement = 0
  let investmentsOther = 0
  let creditDebt = 0
  for (const { type, balance } of items) {
    if (balance === null) continue
    const cents = moneyToCents(balance)
    switch (bucketForAccountType(type)) {
      case 'cash':
        cash += cents
        break
      case 'investments':
        switch (investmentClassForAccountType(type)) {
          case 'liquid':
            investmentsLiquid += cents
            break
          case 'retirement':
            investmentsRetirement += cents
            break
          default:
            investmentsOther += cents
        }
        break
      case 'credit_debt':
        creditDebt += cents
        break
      default:
        break
    }
  }
  // The total is the sum of its parts, so they can never disagree.
  const investments =
    investmentsLiquid + investmentsRetirement + investmentsOther
  const totalAssets = cash + investments
  return {
    cash: centsToMoneyString(cash),
    investments: centsToMoneyString(investments),
    investments_liquid: centsToMoneyString(investmentsLiquid),
    investments_retirement: centsToMoneyString(investmentsRetirement),
    investments_other: centsToMoneyString(investmentsOther),
    liquid_assets: centsToMoneyString(cash + investmentsLiquid),
    total_assets: centsToMoneyString(totalAssets),
    credit_debt: centsToMoneyString(creditDebt),
    net_worth: centsToMoneyString(totalAssets + creditDebt),
    liquid: centsToMoneyString(cash + creditDebt),
  }
}
