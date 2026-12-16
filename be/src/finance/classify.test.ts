import { describe, expect, it } from 'vitest'
import {
  classifyTransactions,
  defaultFlowType,
  type ClassifyTransaction,
  type TransactionUpdate,
} from './classify.js'
import { moneyToCents } from './money.js'
import type { RuleInput } from './rules.js'

function tx(
  id: string,
  extra: Partial<ClassifyTransaction> = {},
): ClassifyTransaction {
  return {
    id,
    accountId: 'acct-1',
    date: '2026-03-01',
    amount: '-10.00',
    description: 'FAKE STORE',
    merchant: null,
    plaidCategory: 'GENERAL_MERCHANDISE > GENERAL_MERCHANDISE_OTHER',
    pending: false,
    flowType: 'expense',
    transferPairId: null,
    categoryId: null,
    categorySource: null,
    ...extra,
  }
}

const plaidIds = (primary: string, detailed: string | null) =>
  `plaid:${primary}:${detailed ?? ''}`

function run(transactions: ClassifyTransaction[], rules: RuleInput[] = []) {
  let n = 0
  return classifyTransactions({
    transactions,
    rules,
    plaidCategoryId: plaidIds,
    newPairId: () => `pair-${++n}`,
  })
}

/** Apply updates the way the job does. */
function apply(rows: ClassifyTransaction[], updates: TransactionUpdate[]) {
  const byId = new Map(updates.map((u) => [u.id, u]))
  return rows.map((r) => ({ ...r, ...byId.get(r.id) }))
}

const rule = (extra: Partial<RuleInput>): RuleInput => ({
  id: 'r1',
  priority: 10,
  matchField: 'description',
  matchType: 'contains',
  pattern: 'ACME LANDLORD',
  accountId: null,
  minAmount: null,
  maxAmount: null,
  categoryId: 'cat-rent',
  flowType: null,
  isActive: true,
  ...extra,
})

describe('moneyToCents', () => {
  it('parses money strings without floats', () => {
    expect(moneyToCents('0.00')).toBe(0)
    expect(moneyToCents('-0.00')).toBe(0)
    expect(moneyToCents('12.3')).toBe(1230)
    expect(moneyToCents('-1500.05')).toBe(-150005)
    expect(moneyToCents('7')).toBe(700)
    expect(() => moneyToCents('1.234')).toThrow()
    expect(() => moneyToCents('abc')).toThrow()
  })
})

describe('classifyTransactions', () => {
  it('assigns Plaid categories to uncategorized rows', () => {
    const { updates, counts } = run([tx('a')])
    expect(updates).toEqual([
      {
        id: 'a',
        flowType: 'expense',
        transferPairId: null,
        categoryId: 'plaid:GENERAL_MERCHANDISE:GENERAL_MERCHANDISE_OTHER',
        categorySource: 'plaid',
      },
    ])
    expect(counts.categorizedFromPlaid).toBe(1)
  })

  it('pairs transfers and marks both legs', () => {
    const { updates, counts } = run([
      tx('out', {
        amount: '-500.00',
        plaidCategory: 'LOAN_PAYMENTS > LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
      }),
      tx('in', {
        accountId: 'card',
        amount: '500.00',
        plaidCategory: 'TRANSFER_IN > TRANSFER_IN_ACCOUNT_TRANSFER',
        flowType: 'expense',
      }),
    ])
    expect(counts.pairsCreated).toBe(1)
    for (const u of updates) {
      expect(u).toMatchObject({
        flowType: 'transfer',
        transferPairId: 'pair-1',
      })
    }
  })

  it('defaults incoming peer-to-peer payments to expense, even over INCOME', () => {
    const p2p = tx('p2p', {
      amount: '40.00',
      description: 'ZELLE PAYMENT FROM FAKE SENDER',
      plaidCategory: 'INCOME > INCOME_OTHER',
      flowType: 'income',
    })
    const venmo = tx('v', {
      amount: '12.00',
      description: 'TRANSFER',
      merchant: 'Venmo',
      plaidCategory: 'INCOME > INCOME_OTHER',
      flowType: 'income',
    })
    const out = tx('out', {
      amount: '-40.00',
      description: 'ZELLE TO FAKE PAYEE',
    })
    const pay = tx('pay', {
      amount: '2000.00',
      description: 'ACME PAYROLL',
      plaidCategory: 'INCOME > INCOME_WAGES',
      flowType: 'expense',
    })
    const result = apply(
      [p2p, venmo, out, pay],
      run([p2p, venmo, out, pay]).updates,
    )
    expect(result.map((r) => [r.id, r.flowType])).toEqual([
      ['p2p', 'expense'],
      ['v', 'expense'],
      ['out', 'expense'],
      ['pay', 'income'],
    ])
    // A rule can still say income.
    const viaRule = run(
      [p2p],
      [rule({ pattern: 'ZELLE PAYMENT FROM', flowType: 'income' })],
    )
    expect(viaRule.updates[0]?.flowType).toBe('income')
    // Word boundary: no false match inside other words.
    expect(
      defaultFlowType(
        { description: 'AZELLEX', merchant: null, plaidCategory: 'INCOME > X' },
        100,
      ),
    ).toBe('income')
  })

  it('rules override Plaid categories and can set flow_type', () => {
    const rent = tx('rent', {
      amount: '-1500.00',
      description: 'ACME LANDLORD ONLINE PMT',
      plaidCategory: 'TRANSFER_OUT > TRANSFER_OUT_ACCOUNT_TRANSFER',
    })
    const { updates, counts } = run(
      [rent],
      [
        rule({
          flowType: 'expense',
          minAmount: '-2000.00',
          maxAmount: '-1000.00',
        }),
      ],
    )
    expect(updates[0]).toMatchObject({
      categoryId: 'cat-rent',
      categorySource: 'rule',
      flowType: 'expense',
    })
    expect(counts.categorizedByRule).toBe(1)

    // Out of the rule's amount range: falls back to Plaid.
    const small = { ...rent, amount: '-50.00' }
    expect(
      run([small], [rule({ minAmount: '-2000.00', maxAmount: '-1000.00' })])
        .updates[0]?.categorySource,
    ).toBe('plaid')
  })

  it('a rule marks a single-leg transfer', () => {
    const r = run(
      [
        tx('move', {
          amount: '-300.00',
          description: 'ACME BROKERAGE DEPOSIT',
        }),
      ],
      [rule({ pattern: 'ACME BROKERAGE', flowType: 'transfer' })],
    )
    expect(r.updates[0]).toMatchObject({
      flowType: 'transfer',
      transferPairId: null,
    })
  })

  it('rules never change a paired leg flow type', () => {
    const r = run(
      [
        tx('out', {
          amount: '-500.00',
          description: 'ACME LANDLORD',
          plaidCategory: 'TRANSFER_OUT > TRANSFER_OUT_ACCOUNT_TRANSFER',
        }),
        tx('in', { accountId: 'other', amount: '500.00' }),
      ],
      [rule({ flowType: 'expense' })],
    )
    const out = r.updates.find((u) => u.id === 'out')
    expect(out).toMatchObject({ flowType: 'transfer', categorySource: 'rule' })
  })

  it('never touches a manual category, nor its flow type', () => {
    const manual = tx('m', {
      description: 'ACME LANDLORD',
      categoryId: 'cat-mine',
      categorySource: 'manual',
      flowType: 'income',
    })
    const { updates } = run([manual], [rule({ flowType: 'expense' })])
    expect(updates).toEqual([])
  })

  it('heals a broken pair back to the default flow, manual rows included', () => {
    const lone = tx('lone', {
      flowType: 'transfer',
      transferPairId: 'gone',
      plaidCategory: 'INCOME > INCOME_WAGES',
      amount: '100.00',
    })
    const manual = tx('man', {
      flowType: 'transfer',
      transferPairId: 'gone2',
      categoryId: 'cat-mine',
      categorySource: 'manual',
    })
    const { updates, counts } = run([lone, manual])
    expect(counts.healed).toBe(2)
    expect(updates.find((u) => u.id === 'lone')).toMatchObject({
      flowType: 'income',
      transferPairId: null,
    })
    expect(updates.find((u) => u.id === 'man')).toMatchObject({
      flowType: 'expense',
      transferPairId: null,
      categoryId: 'cat-mine',
      categorySource: 'manual',
    })
  })

  it('is idempotent: applying the result and re-running changes nothing', () => {
    const rows = [
      tx('a'),
      tx('out', {
        amount: '-500.00',
        plaidCategory: 'LOAN_PAYMENTS > LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
      }),
      tx('in', { accountId: 'card', amount: '500.00' }),
      tx('p2p', {
        amount: '40.00',
        description: 'VENMO FROM FAKE SENDER',
        plaidCategory: 'INCOME > INCOME_OTHER',
        flowType: 'income',
      }),
      tx('rent', { description: 'ACME LANDLORD' }),
      tx('lone', { flowType: 'transfer', transferPairId: 'gone' }),
    ]
    const rules = [rule({ flowType: 'expense' })]
    const first = run(rows, rules)
    expect(first.updates.length).toBeGreaterThan(0)
    const second = run(apply(rows, first.updates), rules)
    expect(second.updates).toEqual([])
    expect(second.counts).toMatchObject({
      pairsCreated: 0,
      healed: 0,
      categorizedFromPlaid: 0,
      categorizedByRule: 0,
      updated: 0,
    })
  })
})
