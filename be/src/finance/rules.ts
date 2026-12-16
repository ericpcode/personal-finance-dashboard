/**
 * Category rules (category_rules table). Pure: no I/O.
 *
 * - Active rules run in ascending priority (ties broken by id); the first
 *   match wins.
 * - A rule matches when its match_field (description or merchant) matches
 *   its pattern, and, when set, the account and the signed amount range
 *   (min_amount <= amount <= max_amount, inclusive) match too.
 * - contains and equals compare case-insensitively (equals also ignores
 *   surrounding whitespace). regex is case-insensitive.
 * - Regexes are validated before use. A pattern that doesn't compile, is
 *   over MAX_PATTERN_LENGTH, uses backreferences, or nests quantifiers (the
 *   usual catastrophic-backtracking shape) is skipped and counted as invalid.
 *   That check is a heuristic; patterns are written by the owner.
 */
import { moneyToCents } from './money.js'

export const MAX_PATTERN_LENGTH = 200
/** Only this much of a field is tested against a regex. */
const MAX_INPUT_LENGTH = 500

export type FlowTypeValue = 'income' | 'expense' | 'transfer'

export interface RuleInput {
  id: string
  priority: number
  matchField: 'description' | 'merchant'
  matchType: 'contains' | 'equals' | 'regex'
  pattern: string
  accountId: string | null
  minAmount: string | null
  maxAmount: string | null
  categoryId: string
  flowType: FlowTypeValue | null
  isActive: boolean
}

export interface RuleTarget {
  accountId: string
  cents: number
  description: string
  merchant: string | null
}

export interface CompiledRule {
  id: string
  categoryId: string
  flowType: FlowTypeValue | null
  matches: (t: RuleTarget) => boolean
}

const BACKREFERENCE = /\\[1-9]|\\k</
/** A group that contains a quantifier and is itself quantified. */
const NESTED_QUANTIFIER =
  /\((?:[^()\\]|\\.)*[*+}](?:[^()\\]|\\.)*\)\s*(?:[*+]|\{\d)/

/** Compile a regex pattern if it's safe to run, else null. */
export function safeRegex(pattern: string): RegExp | null {
  if (!pattern || pattern.length > MAX_PATTERN_LENGTH) return null
  if (BACKREFERENCE.test(pattern) || NESTED_QUANTIFIER.test(pattern)) {
    return null
  }
  try {
    return new RegExp(pattern, 'i')
  } catch {
    return null
  }
}

/** Compile active rules in priority order; count the ones that can't run. */
export function compileRules(rules: RuleInput[]): {
  compiled: CompiledRule[]
  invalid: number
} {
  const active = rules
    .filter((r) => r.isActive)
    .sort((a, b) =>
      a.priority !== b.priority
        ? a.priority - b.priority
        : a.id < b.id
          ? -1
          : a.id > b.id
            ? 1
            : 0,
    )
  const compiled: CompiledRule[] = []
  let invalid = 0
  for (const r of active) {
    let test: (value: string) => boolean
    if (r.matchType === 'regex') {
      const re = safeRegex(r.pattern)
      if (!re) {
        invalid++
        continue
      }
      test = (v) => re.test(v.slice(0, MAX_INPUT_LENGTH))
    } else {
      const needle = r.pattern.trim().toLowerCase()
      if (!needle) {
        invalid++
        continue
      }
      test =
        r.matchType === 'equals'
          ? (v) => v.trim().toLowerCase() === needle
          : (v) => v.toLowerCase().includes(needle)
    }

    let min: number | null = null
    let max: number | null = null
    try {
      min = r.minAmount === null ? null : moneyToCents(r.minAmount)
      max = r.maxAmount === null ? null : moneyToCents(r.maxAmount)
    } catch {
      invalid++
      continue
    }

    compiled.push({
      id: r.id,
      categoryId: r.categoryId,
      flowType: r.flowType,
      matches: (t) => {
        if (r.accountId !== null && r.accountId !== t.accountId) return false
        if (min !== null && t.cents < min) return false
        if (max !== null && t.cents > max) return false
        const field = r.matchField === 'merchant' ? t.merchant : t.description
        return field !== null && test(field)
      },
    })
  }
  return { compiled, invalid }
}

export function firstMatchingRule(
  rules: CompiledRule[],
  t: RuleTarget,
): CompiledRule | undefined {
  return rules.find((r) => r.matches(t))
}
