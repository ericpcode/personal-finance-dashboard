/**
 * Transaction classification: transfer pairs, default flow types, Plaid
 * categories, and category rules. Pure: no I/O. jobs/classify.ts loads the
 * rows, calls this, and writes the returned updates.
 *
 * The result is a full recompute of the desired state of every row, so a
 * second run returns no updates (idempotent). For each row:
 *
 * category_id / category_source
 * - category_source = manual: never changed.
 * - else the first matching active rule: its category, source = rule.
 * - else the row's Plaid category (detailed, or primary if there is no
 *   detailed): source = plaid.
 * - else none.
 *
 * flow_type / transfer_pair_id
 * - In a transfer pair (kept or new): transfer, with the pair id.
 * - Else, category_source = manual: the owner's flow type is kept, except a
 *   leg released from a broken pair goes back to its default.
 * - Else a matching rule with a flow_type override: that flow type (this is
 *   how single-leg transfers are marked).
 * - Else the default: incoming peer-to-peer payments (Zelle, Venmo) are
 *   expense (a refund) even if Plaid says INCOME; otherwise income when the
 *   Plaid primary category is INCOME, else expense.
 *
 * Rules never change a paired leg's flow type (the pair wins), but they do
 * set its category.
 */
import { moneyToCents } from './money.js'
import { parsePlaidCategory } from './plaidCategory.js'
import {
  compileRules,
  firstMatchingRule,
  type FlowTypeValue,
  type RuleInput,
} from './rules.js'
import { matchTransfers } from './transfers.js'

export type CategorySourceValue = 'plaid' | 'rule' | 'manual'

export interface ClassifyTransaction {
  id: string
  accountId: string
  date: string
  /** numeric(14,2) string */
  amount: string
  description: string
  merchant: string | null
  plaidCategory: string | null
  pending: boolean
  flowType: FlowTypeValue
  transferPairId: string | null
  categoryId: string | null
  categorySource: CategorySourceValue | null
}

export interface TransactionUpdate {
  id: string
  flowType: FlowTypeValue
  transferPairId: string | null
  categoryId: string | null
  categorySource: CategorySourceValue | null
}

export interface ClassifyCounts {
  pairsCreated: number
  ambiguous: number
  healed: number
  categorizedFromPlaid: number
  categorizedByRule: number
  invalidRules: number
  updated: number
}

/** Peer-to-peer services, matched as whole words. No personal names. */
const PEER_TO_PEER = /\b(zelle|venmo)\b/i

/** An incoming Zelle or Venmo payment. */
export function isPeerToPeerInbound(
  t: Pick<ClassifyTransaction, 'description' | 'merchant'>,
  cents: number,
): boolean {
  return (
    cents > 0 &&
    (PEER_TO_PEER.test(t.description) ||
      (t.merchant !== null && PEER_TO_PEER.test(t.merchant)))
  )
}

/** Flow type for a row that isn't paired and has no rule override. */
export function defaultFlowType(
  t: Pick<ClassifyTransaction, 'description' | 'merchant' | 'plaidCategory'>,
  cents: number,
): FlowTypeValue {
  if (isPeerToPeerInbound(t, cents)) return 'expense'
  return parsePlaidCategory(t.plaidCategory)?.primary === 'INCOME'
    ? 'income'
    : 'expense'
}

/** Every Plaid (primary, detailed) the categories table needs. */
export function plaidCategoriesNeeded(
  transactions: Pick<ClassifyTransaction, 'plaidCategory'>[],
): { primary: string; detailed: string | null }[] {
  const seen = new Map<string, { primary: string; detailed: string | null }>()
  for (const t of transactions) {
    const p = parsePlaidCategory(t.plaidCategory)
    if (!p) continue
    seen.set(plaidCategoryKey(p.primary, p.detailed), p)
    seen.set(plaidCategoryKey(p.primary, null), {
      primary: p.primary,
      detailed: null,
    })
  }
  return [...seen.values()]
}

export function plaidCategoryKey(primary: string, detailed: string | null) {
  return `${primary}\u0000${detailed ?? ''}`
}

export function classifyTransactions(input: {
  transactions: ClassifyTransaction[]
  rules: RuleInput[]
  /** categories.id for a Plaid (primary, detailed); detailed null = primary. */
  plaidCategoryId: (
    primary: string,
    detailed: string | null,
  ) => string | undefined
  newPairId: () => string
}): { updates: TransactionUpdate[]; counts: ClassifyCounts } {
  const { transactions, plaidCategoryId, newPairId } = input
  const cents = new Map(transactions.map((t) => [t.id, moneyToCents(t.amount)]))
  const centsOf = (t: ClassifyTransaction) => cents.get(t.id) ?? 0

  const transfers = matchTransfers(
    transactions.map((t) => ({
      id: t.id,
      accountId: t.accountId,
      date: t.date,
      cents: centsOf(t),
      primary: parsePlaidCategory(t.plaidCategory)?.primary ?? null,
      pending: t.pending,
      transferPairId: t.transferPairId,
    })),
    newPairId,
  )
  const { compiled, invalid } = compileRules(input.rules)

  const counts: ClassifyCounts = {
    pairsCreated: transfers.created,
    ambiguous: transfers.ambiguous,
    healed: transfers.healed,
    categorizedFromPlaid: 0,
    categorizedByRule: 0,
    invalidRules: invalid,
    updated: 0,
  }
  const updates: TransactionUpdate[] = []

  for (const t of transactions) {
    const c = centsOf(t)
    const manual = t.categorySource === 'manual'
    const rule = manual
      ? undefined
      : firstMatchingRule(compiled, {
          accountId: t.accountId,
          cents: c,
          description: t.description,
          merchant: t.merchant,
        })

    // Category.
    let categoryId = t.categoryId
    let categorySource = t.categorySource
    if (!manual) {
      if (rule) {
        categoryId = rule.categoryId
        categorySource = 'rule'
      } else {
        const p = parsePlaidCategory(t.plaidCategory)
        const id = p ? plaidCategoryId(p.primary, p.detailed) : undefined
        categoryId = id ?? null
        categorySource = id ? 'plaid' : null
      }
    }

    // Flow type and pair.
    const pairId = transfers.pairOf.get(t.id) ?? null
    let flowType: FlowTypeValue
    if (pairId) {
      flowType = 'transfer'
    } else if (manual) {
      flowType = t.transferPairId ? defaultFlowType(t, c) : t.flowType
    } else if (rule?.flowType) {
      flowType = rule.flowType
    } else {
      flowType = defaultFlowType(t, c)
    }

    const categoryChanged =
      categoryId !== t.categoryId || categorySource !== t.categorySource
    const changed =
      categoryChanged || flowType !== t.flowType || pairId !== t.transferPairId
    if (!changed) continue

    updates.push({
      id: t.id,
      flowType,
      transferPairId: pairId,
      categoryId,
      categorySource,
    })
    const ruleChangedFlow =
      !pairId && !!rule?.flowType && flowType !== t.flowType
    if (categorySource === 'rule' && (categoryChanged || ruleChangedFlow)) {
      counts.categorizedByRule++
    } else if (categoryChanged && categorySource === 'plaid') {
      counts.categorizedFromPlaid++
    }
  }
  counts.updated = updates.length
  return { updates, counts }
}
