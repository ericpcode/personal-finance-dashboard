import { allocationInputs } from '@/features/overview/allocationOption.ts'
import { allocate } from '@/lib/allocation.ts'
import { amountDisplay } from '@/features/transactions/amountDisplay.ts'
import { isPositiveMoney } from '@/lib/money.ts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  accountsResponseSchema,
  cashSchema,
  categoriesResponseSchema,
  holdingsSchema,
  monthlySummarySchema,
  netWorthHistorySchema,
  netWorthSchema,
  spendingSchema,
  transactionSummarySchema,
  transactionsSchema,
} from '@/api/schemas.ts'
import { mockFetch, renderApp } from '@/test/render.tsx'
import { TOKEN_KEY } from '@/lib/storage.ts'
import { createDemoClient } from './data.ts'

describe('demo data matches the real API schemas', () => {
  const client = createDemoClient(new Date(2026, 5, 15))

  it('accounts', async () => {
    accountsResponseSchema.parse(await client.getAccounts())
  })
  it('net worth, history, summary, spending, transactions, holdings', async () => {
    netWorthSchema.parse(await client.getNetWorth())
    netWorthHistorySchema.parse(await client.getNetWorthHistory())
    monthlySummarySchema.parse(await client.getMonthlySummary())
    spendingSchema.parse(await client.getSpendingByCategory())
    transactionsSchema.parse(await client.getTransactions())
    holdingsSchema.parse(await client.getHoldings())
    cashSchema.parse(await client.getCash())
    transactionSummarySchema.parse(await client.getTransactionSummary())
  })

  it('transaction totals agree with the listed rows (checked in cents)', async () => {
    const cents = (s: string) => BigInt(s.replace('.', ''))
    const filters = [
      {},
      { flowType: 'expense' as const },
      { flowType: 'transfer' as const },
      { accountId: 'demo-card' },
      { categoryId: 'demo-cat-food' },
      { uncategorized: true },
      { from: '2026-05-01', to: '2026-05-31', accountId: 'demo-checking' },
      { from: '1999-01-01', to: '1999-12-31' },
    ]
    for (const f of filters) {
      const rows = []
      let cursor: string | undefined
      for (;;) {
        const page = await client.getTransactions({ ...f, limit: 200, cursor })
        rows.push(...page.items)
        if (!page.next_cursor) break
        cursor = page.next_cursor
      }
      const s = await client.getTransactionSummary(f)
      const transferBasis = f.flowType === 'transfer'
      const counted = rows.filter(
        (t) => !t.pending && (transferBasis || t.flow_type !== 'transfer'),
      )
      expect(s.basis).toBe(transferBasis ? 'transfer' : 'income_expense')
      expect(s.count).toBe(counted.length)
      expect(s.excluded_pending).toBe(rows.filter((t) => t.pending).length)
      expect(s.count + s.excluded_pending + s.excluded_transfers).toBe(
        rows.length,
      )
      const amounts = counted.map((t) => cents(t.amount))
      const inC = amounts.filter((c) => c > 0n).reduce((a, c) => a + c, 0n)
      const outC = amounts.filter((c) => c < 0n).reduce((a, c) => a - c, 0n)
      expect(cents(s.money_in)).toBe(inC)
      expect(cents(s.money_out)).toBe(outC)
      expect(cents(s.net)).toBe(inC - outC)
    }
  })

  it('cash matches net worth, and the card bills add up in cents', async () => {
    const nw = await client.getNetWorth()
    const cash = await client.getCash()
    const cents = (s: string) => BigInt(s.replace('.', ''))
    expect(cash.cash).toBe(nw.cash)
    expect(cash.accounts.map((a) => a.id)).toEqual(
      nw.accounts.filter((a) => a.bucket === 'cash').map((a) => a.id),
    )
    // The due card first, the card with no due day last.
    expect(cash.bills.map((b) => b.next_due_date === null)).toEqual([
      false,
      true,
    ])
    let left = cents(cash.cash)
    for (const bill of cash.bills) {
      left -= cents(bill.owed)
      expect(cents(bill.cash_after)).toBe(left)
    }
    expect(cents(cash.cash_after_cards)).toBe(left)
    expect(cash.cards_owed_total).toBe(nw.credit_card_owed)
  })

  it('totals are consistent (whole-dollar fake data, checked in cents)', async () => {
    const nw = await client.getNetWorth()
    const cents = (s: string) => BigInt(s.replace('.', ''))
    expect(cents(nw.cash) + cents(nw.investments)).toBe(cents(nw.total_assets))
    expect(cents(nw.total_assets) + cents(nw.credit_debt)).toBe(
      cents(nw.net_worth),
    )
    expect(cents(nw.cash) + cents(nw.credit_debt)).toBe(cents(nw.liquid))
    const history = await client.getNetWorthHistory()
    expect(history.points.at(-1)).toMatchObject({
      net_worth: nw.net_worth,
      liquid: nw.liquid,
    })
  })

  it('pages transactions with a cursor and no repeats', async () => {
    const first = await client.getTransactions({ limit: 5 })
    expect(first.items).toHaveLength(5)
    expect(first.next_cursor).not.toBeNull()
    const second = await client.getTransactions({
      limit: 5,
      cursor: first.next_cursor!,
    })
    const ids = [...first.items, ...second.items].map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('has about 150 fake transactions, in API order, covering every case', async () => {
    const all: Awaited<ReturnType<typeof client.getTransactions>>['items'] = []
    let cursor: string | undefined
    do {
      const page = await client.getTransactions({ limit: 200, cursor })
      transactionsSchema.parse(page)
      all.push(...page.items)
      cursor = page.next_cursor ?? undefined
    } while (cursor)
    expect(all.length).toBeGreaterThanOrEqual(130)
    expect(all.length).toBeLessThanOrEqual(180)
    // Newest first: date descending, then id descending.
    for (let i = 1; i < all.length; i++) {
      const [a, b] = [all[i - 1], all[i]]
      expect(a.date > b.date || (a.date === b.date && a.id > b.id)).toBe(true)
    }
    expect(new Set(all.map((t) => t.id)).size).toBe(all.length)
    expect(all.some((t) => t.pending)).toBe(true)
    expect(all.some((t) => t.flow_type === 'transfer')).toBe(true)
    expect(
      all.some((t) => t.flow_type === 'expense' && !t.amount.startsWith('-')),
    ).toBe(true)
    expect(
      all.some((t) => t.category_id === null && t.flow_type !== 'transfer'),
    ).toBe(true)
    expect(all.some((t) => t.description.length > 100)).toBe(true)
    expect(all.some((t) => t.flow_type === 'income')).toBe(true)
  })

  describe('sorting, like the API', () => {
    const cents = (amount: string) => {
      const c = BigInt(amount.replace('.', ''))
      return c < 0n ? -c : c
    }
    type Item = Awaited<
      ReturnType<typeof client.getTransactions>
    >['items'][number]
    const walk = async (
      sort: 'newest' | 'amount_desc' | 'amount_asc',
      limit = 7,
    ) => {
      const out: Item[] = []
      let cursor: string | undefined
      do {
        const page = await client.getTransactions({ limit, sort, cursor })
        transactionsSchema.parse(page)
        out.push(...page.items)
        cursor = page.next_cursor ?? undefined
      } while (cursor)
      return out
    }
    const expected = (items: Item[], sort: string) =>
      [...items]
        .sort((a, b) => {
          const newest =
            a.date === b.date
              ? a.id < b.id
                ? 1
                : -1
              : a.date < b.date
                ? 1
                : -1
          if (sort === 'newest') return newest
          const x = cents(a.amount)
          const y = cents(b.amount)
          if (x === y) return newest
          return (sort === 'amount_desc' ? x < y : x > y) ? 1 : -1
        })
        .map((t) => t.id)

    it.each(['newest', 'amount_desc', 'amount_asc'] as const)(
      '%s pages to the end in the BigInt order, with ties newest first',
      async (sort) => {
        const all = await walk('newest', 200)
        const got = await walk(sort)
        expect(new Set(got.map((t) => t.id)).size).toBe(all.length)
        expect(got.map((t) => t.id)).toEqual(expected(all, sort))
        // The demo has equal amounts, so the tiebreak is really exercised.
        const sizes = all.map((t) => cents(t.amount))
        expect(new Set(sizes).size).toBeLessThan(sizes.length)
      },
    )

    it('sorts by size: money in and out both count', async () => {
      const [top] = (
        await client.getTransactions({ limit: 1, sort: 'amount_desc' })
      ).items
      const all = await walk('newest', 200)
      const max = all.reduce(
        (m, t) => (cents(t.amount) > m ? cents(t.amount) : m),
        0n,
      )
      expect(cents(top!.amount)).toBe(max)
    })

    it('refuses a cursor from another sort, or one naming no row', async () => {
      const first = await client.getTransactions({
        limit: 5,
        sort: 'amount_desc',
      })
      await expect(
        client.getTransactions({ limit: 5, cursor: first.next_cursor! }),
      ).rejects.toThrow()
      await expect(
        client.getTransactions({
          limit: 5,
          sort: 'amount_asc',
          cursor: first.next_cursor!,
        }),
      ).rejects.toThrow()
      await expect(
        client.getTransactions({ limit: 5, cursor: 'newest:no-such-row' }),
      ).rejects.toThrow()
    })

    it('filters and sorts together', async () => {
      const page = await client.getTransactions({
        limit: 200,
        flowType: 'expense',
        sort: 'amount_asc',
      })
      expect(page.items.every((t) => t.flow_type === 'expense')).toBe(true)
      expect(page.items.map((t) => t.id)).toEqual(
        expected(page.items, 'amount_asc'),
      )
    })
  })

  it('pages the demo transactions over several pages of 50', async () => {
    const first = await client.getTransactions({ limit: 50 })
    const second = await client.getTransactions({
      limit: 50,
      cursor: first.next_cursor!,
    })
    const third = await client.getTransactions({
      limit: 50,
      cursor: second.next_cursor!,
    })
    expect(third.next_cursor).not.toBeNull()
  })

  it('categories match the real shape: a tree, parents first, names and ids only', async () => {
    const { categories } = await client.getCategories()
    categoriesResponseSchema.parse({ categories })
    for (const c of categories) {
      expect(Object.keys(c).sort()).toEqual(['id', 'name', 'parent_id'])
      if (c.parent_id) {
        const parentIndex = categories.findIndex((p) => p.id === c.parent_id)
        expect(parentIndex).toBeGreaterThanOrEqual(0)
        expect(parentIndex).toBeLessThan(categories.indexOf(c))
      }
    }
    expect(categories.some((c) => c.parent_id === null)).toBe(true)
    expect(categories.some((c) => c.parent_id !== null)).toBe(true)
  })

  it('every transaction category exists in the category list', async () => {
    const { categories } = await client.getCategories()
    const ids = new Set(categories.map((c) => c.id))
    const { items } = await client.getTransactions({ limit: 200 })
    for (const t of items) {
      if (t.category_id) expect(ids.has(t.category_id)).toBe(true)
    }
  })

  describe('transaction filters work like the API', () => {
    const everything = () => client.getTransactions({ limit: 200 })

    it('date range, account and flow type', async () => {
      const { items: all } = await everything()
      const range = await client.getTransactions({
        limit: 200,
        from: '2026-06-01',
        to: '2026-06-10',
      })
      expect(range.items.length).toBeGreaterThan(0)
      expect(range.items.length).toBeLessThan(all.length)
      for (const t of range.items) {
        expect(t.date >= '2026-06-01' && t.date <= '2026-06-10').toBe(true)
      }
      const card = await client.getTransactions({
        limit: 200,
        accountId: 'demo-card',
        flowType: 'expense',
      })
      expect(card.items.length).toBeGreaterThan(0)
      for (const t of card.items) {
        expect(t.account_id).toBe('demo-card')
        expect(t.flow_type).toBe('expense')
      }
    })

    it('a top-level category includes its children; a child is exact', async () => {
      const food = await client.getTransactions({
        limit: 200,
        categoryId: 'demo-cat-food',
      })
      const dining = await client.getTransactions({
        limit: 200,
        categoryId: 'demo-cat-dining',
      })
      expect(dining.items.length).toBeGreaterThan(0)
      expect(food.items.length).toBeGreaterThan(dining.items.length)
      expect(
        dining.items.every((t) => t.category_id === 'demo-cat-dining'),
      ).toBe(true)
    })

    it('uncategorized leaves out transfers, and can not combine with a category', async () => {
      const none = await client.getTransactions({
        limit: 200,
        uncategorized: true,
      })
      expect(none.items.length).toBeGreaterThan(0)
      for (const t of none.items) {
        expect(t.category_id).toBeNull()
        expect(t.flow_type).not.toBe('transfer')
      }
      const transfers = await client.getTransactions({
        limit: 200,
        uncategorized: true,
        flowType: 'transfer',
      })
      expect(transfers.items).toHaveLength(0)
      await expect(
        client.getTransactions({
          uncategorized: true,
          categoryId: 'demo-cat-food',
        }),
      ).rejects.toMatchObject({ kind: 'bad_request' })
    })

    it('paging a filtered list gives the same rows as one big request', async () => {
      const whole = await client.getTransactions({
        limit: 200,
        flowType: 'expense',
      })
      const ids: string[] = []
      let cursor: string | undefined
      do {
        const page = await client.getTransactions({
          limit: 7,
          flowType: 'expense',
          cursor,
        })
        ids.push(...page.items.map((t) => t.id))
        cursor = page.next_cursor ?? undefined
      } while (cursor)
      expect(ids).toEqual(whole.items.map((t) => t.id))
    })
  })

  describe('demo spending by month', () => {
    const cents = (v: string) => BigInt(v.replace('.', ''))
    const sum = (values: string[]) =>
      values.reduce((total, v) => total + cents(v), 0n)

    it('every month adds up to its total and to the monthly summary', async () => {
      const summary = await client.getMonthlySummary()
      expect(summary.months).toHaveLength(12)
      for (const { month, expenses } of summary.months) {
        for (const level of ['top', 'detailed'] as const) {
          const spending = await client.getSpendingByCategory({ month, level })
          spendingSchema.parse(spending)
          expect(spending.level).toBe(level)
          expect(sum(spending.categories.map((c) => c.amount))).toBe(
            cents(spending.total),
          )
          expect(spending.total).toBe(expenses)
        }
      }
    })

    it('the top level is the detailed level rolled up', async () => {
      const month = '2026-03'
      const top = await client.getSpendingByCategory({ month, level: 'top' })
      const detailed = await client.getSpendingByCategory({
        month,
        level: 'detailed',
      })
      for (const parent of top.categories) {
        const children = detailed.categories.filter(
          (c) => (c.parent_id ?? c.category_id) === parent.category_id,
        )
        expect(sum(children.map((c) => c.amount))).toBe(cents(parent.amount))
      }
    })

    it('has a drill-down: parents with subcategories, ranked biggest first', async () => {
      const detailed = await client.getSpendingByCategory({
        month: '2026-06',
        level: 'detailed',
      })
      expect(detailed.categories.some((c) => c.parent_id !== null)).toBe(true)
      expect(detailed.categories.find((c) => c.name === 'Rent')).toMatchObject({
        parent_name: 'Housing',
      })
      const amounts = detailed.categories.map((c) => cents(c.amount))
      expect(amounts).toEqual([...amounts].sort((a, b) => (a < b ? -1 : 1)))
      const top = await client.getSpendingByCategory({
        month: '2026-06',
        level: 'top',
      })
      expect(top.categories.every((c) => c.parent_id === null)).toBe(true)
    })

    it('has one month with a net-refund category, and an Uncategorized row', async () => {
      const refunded = await client.getSpendingByCategory({
        month: '2026-01',
        level: 'top',
      })
      expect(refunded.categories.some((c) => !c.amount.startsWith('-'))).toBe(
        true,
      )
      expect(refunded.categories.some((c) => c.category_id === null)).toBe(true)
    })

    it('returns an empty month outside the twelve, and defaults to this month', async () => {
      const old = await client.getSpendingByCategory({ month: '2020-01' })
      expect(old.categories).toEqual([])
      expect(old.total).toBe('0.00')
      const now = await client.getSpendingByCategory()
      expect(now.from).toBe('2026-06-01')
      expect(now.total).toBe('-2760.00')
    })

    it('a date range adds up its months, and matches the monthly summary', async () => {
      const summary = await client.getMonthlySummary()
      for (const year of ['2025', '2026']) {
        const inYear = summary.months.filter((m) => m.month.startsWith(year))
        expect(inYear.length).toBeGreaterThan(0)
        for (const level of ['top', 'detailed'] as const) {
          const spending = await client.getSpendingByCategory({
            from: `${year}-01-01`,
            to: `${year}-12-31`,
            level,
          })
          spendingSchema.parse(spending)
          expect(spending.from).toBe(`${year}-01-01`)
          expect(spending.to).toBe(`${year}-12-31`)
          expect(sum(spending.categories.map((c) => c.amount))).toBe(
            cents(spending.total),
          )
          expect(cents(spending.total)).toBe(sum(inYear.map((m) => m.expenses)))
        }
      }
    })

    it('a range with no data is empty', async () => {
      const empty = await client.getSpendingByCategory({
        from: '2020-01-01',
        to: '2020-12-31',
      })
      expect(empty.categories).toEqual([])
      expect(empty.total).toBe('0.00')
    })

    it('rejects a range the way the API does', async () => {
      await expect(
        client.getSpendingByCategory({ from: '2026-01-01' }),
      ).rejects.toMatchObject({ kind: 'bad_request' })
      await expect(
        client.getSpendingByCategory({ from: '2026-03-01', to: '2026-01-01' }),
      ).rejects.toMatchObject({ kind: 'bad_request' })
      await expect(
        client.getSpendingByCategory({
          month: '2026-01',
          from: '2026-01-01',
          to: '2026-01-31',
        }),
      ).rejects.toMatchObject({ kind: 'bad_request' })
    })

    it('only uses category ids that exist in the category list', async () => {
      const ids = new Set(
        (await client.getCategories()).categories.map((c) => c.id),
      )
      const detailed = await client.getSpendingByCategory({
        month: '2026-02',
        level: 'detailed',
      })
      for (const c of detailed.categories) {
        if (c.category_id) expect(ids.has(c.category_id)).toBe(true)
      }
    })
  })

  describe('demo account names', () => {
    it('some bank names are vague, and a nickname overrides one of them', async () => {
      const { accounts } = await client.getAccounts()
      const card = accounts.find((a) => a.id === 'demo-card')
      expect(card).toMatchObject({
        name: 'Example Card',
        bank_name: 'CREDIT CARD',
        institution: 'Example Card Co',
        last4: '5555',
      })
      // A vague bank name with no nickname: name is the bank's name.
      const loan = accounts.find((a) => a.id === 'demo-loan')
      expect(loan).toMatchObject({ name: 'LOAN', bank_name: 'LOAN' })
      // Without a nickname the display name is the bank name.
      const without = accounts.filter((a) => a.name === a.bank_name)
      expect(without.length).toBeGreaterThan(0)
      expect(accounts.some((a) => a.name !== a.bank_name)).toBe(true)
    })

    it('covers the label edge cases: mask in the name, and name starting with the institution', async () => {
      const { accounts } = await client.getAccounts()
      expect(
        accounts.some((a) => a.last4 && a.name.includes(`**${a.last4}`)),
      ).toBe(true)
      expect(
        accounts.some((a) =>
          a.name.toLowerCase().startsWith(a.institution.toLowerCase()),
        ),
      ).toBe(true)
    })

    it('every endpoint agrees on each account name, institution, and last4', async () => {
      const { accounts } = await client.getAccounts()
      const byId = new Map(accounts.map((a) => [a.id, a]))
      const { items } = await client.getTransactions({ limit: 200 })
      for (const t of items) {
        const account = byId.get(t.account_id)
        expect(account).toBeDefined()
        expect(t.account_name).toBe(account!.name)
        expect(t.account_institution).toBe(account!.institution)
        expect(t.account_last4).toBe(account!.last4)
      }
      const nw = await client.getNetWorth()
      for (const a of nw.accounts) expect(a.name).toBe(byId.get(a.id)!.name)
      const holdings = await client.getHoldings()
      for (const h of holdings.accounts) {
        expect(h.account_name).toBe(byId.get(h.account_id)!.name)
      }
    })

    it('never exposes a nickname field', async () => {
      expect(JSON.stringify(await client.getAccounts())).not.toContain(
        'nickname',
      )
    })
  })

  it('gives holdings fake times relative to its own now', async () => {
    const now = new Date('2026-06-15T16:00:30Z')
    const { accounts } = await createDemoClient(now).getHoldings()
    for (const a of accounts) {
      expect(a.synced_at).toBe('2026-06-15T14:00:00.000Z')
    }
    const crypto = accounts.find((a) => a.account_type === 'crypto')!
    const times = crypto.positions.map((p) => p.price_as_of)
    expect(times).toEqual([
      '2026-06-15T15:45:00.000Z',
      '2026-06-15T15:40:00.000Z',
    ])
    // The oldest coin price time, as the API would report it.
    expect(crypto.prices_as_of).toBe('2026-06-15T15:40:00.000Z')
    for (const a of accounts.filter((x) => x.account_type !== 'crypto')) {
      expect(a.prices_as_of).toBeNull()
      expect(a.positions.every((p) => p.price_as_of === null)).toBe(true)
    }
  })

  it('uses only obviously fake names', async () => {
    const text = JSON.stringify(await client.getAccounts())
    expect(text).toMatch(/Demo/)
  })
})

// The history table repeats the figure, so look inside the net worth card.
async function netWorthCard(text: string) {
  const card = await screen.findByRole('region', { name: 'Net worth' })
  return within(card).findByText(text)
}

describe('demo investment split', () => {
  const client = createDemoClient(new Date(2026, 5, 15))
  // Exact integer cents from the money strings (test code only).
  const cents = (v: string) => BigInt(v.replace('.', ''))

  it('the parts add up to the investments total, today and every day', async () => {
    const now = await client.getNetWorth()
    const history = await client.getNetWorthHistory()
    for (const t of [now, ...history.points]) {
      expect(
        cents(t.investments_liquid) +
          cents(t.investments_retirement) +
          cents(t.investments_other),
      ).toBe(cents(t.investments))
      expect(cents(t.liquid_assets)).toBe(
        cents(t.cash) + cents(t.investments_liquid),
      )
      // The old field keeps its meaning: cash after debt.
      expect(cents(t.liquid)).toBe(cents(t.cash) + cents(t.credit_debt))
    }
  })

  it('has rows for every transaction style, so one screenshot shows them all', async () => {
    const { items } = await client.getTransactions({ limit: 200 })
    const kinds = new Set(
      items.map((t) => amountDisplay(t).tone + (t.pending ? ':pending' : '')),
    )
    expect(kinds).toContain('inflow') // income
    expect(kinds).toContain('outflow')
    expect(kinds).toContain('muted:pending')
    expect(kinds).toContain('muted') // transfers
    expect(
      items.some(
        (t) => t.flow_type === 'transfer' && isPositiveMoney(t.amount),
      ),
    ).toBe(true)
    expect(
      items.some(
        (t) => t.flow_type === 'transfer' && !isPositiveMoney(t.amount),
      ),
    ).toBe(true)
    // A refund: a positive amount on an expense.
    expect(
      items.some((t) => t.flow_type === 'expense' && isPositiveMoney(t.amount)),
    ).toBe(true)
    expect(items.some((t) => t.flow_type === 'income')).toBe(true)
  })

  it('has two fake cards, one due soon and one with no due day, and the same debt', async () => {
    const nw = await client.getNetWorth()
    const cards = nw.accounts.filter((x) => x.type === 'credit')
    expect(cards.map((c) => c.owed)).toEqual(['750.00', '500.00'])
    expect(cards.map((c) => c.institution)).toEqual([
      'Example Card Co',
      'Sample Credit Union',
    ])
    expect(nw.credit_card_owed).toBe('1250.00')
    expect(nw.credit_debt).toBe('-4250.00')
    const [dated, undated] = cards
    expect(dated?.days_until_due).toBe(4)
    // The date is the demo's own today plus 4 days, never a fixed date.
    expect(dated?.next_due_date).toBe(
      new Date(Date.parse(`${nw.as_of}T00:00:00Z`) + 4 * 86_400_000)
        .toISOString()
        .slice(0, 10),
    )
    expect([undated?.next_due_date, undated?.days_until_due]).toEqual([
      null,
      null,
    ])
  })

  it('splits the debt into cards and loans, exactly, today and every day', async () => {
    const now = await client.getNetWorth()
    const history = await client.getNetWorthHistory()
    for (const t of [now, ...history.points]) {
      expect(cents(t.credit_card_owed) + cents(t.loan_owed)).toBe(
        -cents(t.credit_debt),
      )
      expect(cents(t.net_worth)).toBe(
        cents(t.total_assets) + cents(t.credit_debt),
      )
    }
    expect(now).toMatchObject({
      credit_card_owed: '1250.00',
      loan_owed: '3000.00',
      credit_debt: '-4250.00',
    })
    // The as-of date is the demo's own "today", not a fixed date.
    expect(now.credit_card_as_of).toBe(now.as_of)
  })

  it('splits the demo accounts the way the card says', async () => {
    const now = await client.getNetWorth()
    expect(now).toMatchObject({
      investments: '51000.00',
      investments_liquid: '30000.00',
      investments_retirement: '18000.00',
      investments_other: '3000.00',
      liquid_assets: '42500.00',
    })
  })
})

describe('demo allocation', () => {
  it('has four slices, with exact percentages that total 100.0, and a debt line', async () => {
    const now = await createDemoClient(new Date(2026, 5, 15)).getNetWorth()
    const result = allocate(allocationInputs(now))
    if (result.kind !== 'ok') throw new Error('expected a split')
    expect(result.slices.map((s) => s.label)).toEqual([
      'Cash',
      'Liquid investments',
      'Retirement',
      'Other investments',
    ])
    // 12500, 30000, 18000, 3000 of 63500.
    expect(result.slices.map((s) => s.percent)).toEqual([
      '19.7%',
      '47.2%',
      '28.4%',
      '4.7%',
    ])
    expect(result.slices.reduce((sum, s) => sum + s.units, 0n)).toBe(1000n)
    expect(now.credit_card_owed).toBe('1250.00')
  })

  it('shows all four colors and the debt line on the Overview, with no network', async () => {
    const fetchMock = mockFetch(() => {
      throw new Error('demo mode must not call fetch')
    })
    renderApp()
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Try demo data' }))
    const card = await screen.findByRole('region', {
      name: 'Net worth allocation',
    })
    const list = await within(card).findByRole('list', {
      name: 'Allocation by bucket',
    })
    expect(within(list).getAllByRole('listitem')).toHaveLength(4)
    expect(
      within(card).getByText('Credit card balance owed').closest('p'),
    ).toHaveTextContent('$1,250.00')
    const colors = [...list.querySelectorAll('li [aria-hidden="true"]')].map(
      (el) => (el as HTMLElement).style.backgroundColor,
    )
    expect(new Set(colors).size).toBe(4)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('demo mode', () => {
  it('shows filtered transaction totals with fake data and no network', async () => {
    const fetchMock = mockFetch(() => {
      throw new Error('demo mode must not call fetch')
    })
    renderApp()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Try demo data' }))
    await user.click(await screen.findByRole('link', { name: 'Transactions' }))
    await user.selectOptions(await screen.findByLabelText('Type'), 'expense')
    const region = await screen.findByRole('region', {
      name: 'Totals for the filtered transactions',
    })
    expect(await within(region).findByText(/^\d+ counted$/)).toBeVisible()
    expect(within(region).getByText('Money out (before refunds)')).toBeVisible()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows the Cash tab with fake data and no network', async () => {
    const fetchMock = mockFetch(() => {
      throw new Error('demo mode must not call fetch')
    })
    renderApp()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Try demo data' }))
    await user.click(await screen.findByRole('link', { name: 'Cash' }))
    const accounts = await screen.findByRole('region', {
      name: 'Cash accounts',
    })
    expect(await within(accounts).findByText('$12,500.00')).toBeVisible()
    const bills = screen.getByRole('region', {
      name: 'Upcoming card bills vs cash',
    })
    expect(
      await within(bills).findByText('Cash after paying all card balances'),
    ).toBeVisible()
    expect(within(bills).getByText('No due date set')).toBeVisible()
    expect(
      await screen.findByRole('region', { name: 'Monthly cash flow' }),
    ).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('makes zero network calls and shows the demo banner', async () => {
    const fetchMock = mockFetch(() => {
      throw new Error('demo mode must not call fetch')
    })
    renderApp()
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Try demo data' }))

    expect(
      await screen.findByText(/Demo data: fake accounts/),
    ).toBeInTheDocument()
    // Fake net worth (whole-dollar demo constants) renders through the real card.
    expect(await netWorthCard('$59,250.00')).toBeInTheDocument()
    // The split shows in the demo too: Liquid (cash + brokerage + crypto) and
    // Retirement, and an "Other investments" row for the fake health savings.
    const card = screen.getByRole('region', { name: 'Net worth' })
    expect(within(card).getByText('$42,500.00')).toBeVisible()
    expect(within(card).getAllByText('$18,000.00').length).toBeGreaterThan(0)
    expect(within(card).getByText('Other investments')).toBeVisible()
    expect(within(card).getAllByText('$3,000.00').length).toBeGreaterThan(0)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull()
  })

  it('can be left, returning to the unlock screen', async () => {
    mockFetch(() => {
      throw new Error('no fetch')
    })
    renderApp()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Try demo data' }))
    await user.click(await screen.findByRole('button', { name: 'Exit demo' }))
    expect(
      await screen.findByRole('button', { name: 'Unlock' }),
    ).toBeInTheDocument()
  })

  it('VITE_DEMO=true starts in demo with no unlock screen and no way out', async () => {
    const fetchMock = mockFetch(() => {
      throw new Error('demo mode must not call fetch')
    })
    // Even a stored token must not be used in a demo-only build.
    window.sessionStorage.setItem(TOKEN_KEY, 'leftover-token')
    vi.stubEnv('VITE_DEMO', 'true')
    renderApp()
    expect(
      await screen.findByText(/Demo data: fake accounts/),
    ).toBeInTheDocument()
    expect(await netWorthCard('$59,250.00')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /lock|exit demo/i }),
    ).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('the Transactions page works in demo mode with zero network calls', async () => {
    const fetchMock = mockFetch(() => {
      throw new Error('demo mode must not call fetch')
    })
    window.sessionStorage.setItem(TOKEN_KEY, 'leftover-token')
    vi.stubEnv('VITE_DEMO', 'true')
    renderApp({ route: '/transactions' })
    const user = userEvent.setup()
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(screen.getByText('50 transactions loaded')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    expect(
      await screen.findByText('100 transactions loaded'),
    ).toBeInTheDocument()
    // Sorting runs against the demo client too, from the first page.
    await user.selectOptions(screen.getByLabelText('Sort'), 'amount_desc')
    expect(
      await screen.findByRole('table', {
        name: 'Transactions, largest amount first (money in or out)',
      }),
    ).toBeInTheDocument()
    expect(screen.getByText('50 transactions loaded')).toBeInTheDocument()
    // Filters run against the demo client.
    await user.selectOptions(screen.getByLabelText('Category'), 'uncategorized')
    expect(await screen.findByText(/transactions? loaded/)).toBeInTheDocument()
    for (const row of await screen.findAllByRole('rowheader')) {
      expect(row.textContent).not.toMatch(/^TRANSFER/)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('the Spending page works in demo mode: months, drill-down, zero network calls', async () => {
    const fetchMock = mockFetch(() => {
      throw new Error('demo mode must not call fetch')
    })
    vi.stubEnv('VITE_DEMO', 'true')
    renderApp({ route: '/spending' })
    const user = userEvent.setup()
    const list = await screen.findByRole('list', { name: 'Categories' })
    expect(within(list).getByText('Housing')).toBeInTheDocument()
    await user.click(
      await within(list).findByRole('button', {
        name: 'Subcategories of Housing',
      }),
    )
    const sub = await screen.findByRole('list', { name: 'Categories' })
    expect(within(sub).getByText('Rent')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'All categories' }))
    await user.click(
      await screen.findByRole('button', { name: 'Previous month' }),
    )
    expect(
      await screen.findByRole('list', { name: 'Categories' }),
    ).toBeInTheDocument()
    // Whole-year view runs against the demo client too.
    await user.selectOptions(screen.getByLabelText('Month'), '')
    expect(
      await screen.findByRole('button', { name: 'Next year' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('list', { name: 'Categories' }),
    ).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Year'), '2025')
    await waitFor(() =>
      expect(screen.getByLabelText('Year')).toHaveValue('2025'),
    )
    // The demo only has data for its twelve months, so an earlier year is empty.
    expect(
      await screen.findByText('No spending recorded for this year.'),
    ).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('the Transactions page shows institution and last four, without repeating a mask', async () => {
    const fetchMock = mockFetch(() => {
      throw new Error('demo mode must not call fetch')
    })
    vi.stubEnv('VITE_DEMO', 'true')
    renderApp({ route: '/transactions' })
    await screen.findByRole('table')
    const rowsText = () =>
      screen.getAllByRole('row').map((r) => r.textContent ?? '')
    await waitFor(() =>
      expect(
        rowsText().some((t) =>
          t.includes('Example Card Co, Example Card ••5555'),
        ),
      ).toBe(true),
    )
    // The bank already put **1111 in this name, so no second mask.
    expect(
      rowsText().some((t) => t.includes('Example Bank, Demo Checking **1111')),
    ).toBe(true)
    expect(rowsText().some((t) => t.includes('**1111 ••1111'))).toBe(false)
    const filter = screen.getByLabelText('Account')
    await waitFor(() =>
      expect(
        within(filter).getByRole('option', {
          name: 'Example Card Co, Example Card ••5555',
        }),
      ).toBeInTheDocument(),
    )
    // Starts with its institution: the institution is not repeated.
    expect(
      within(filter).getByRole('option', {
        name: 'Sample Brokerage Individual ••3333',
      }),
    ).toBeInTheDocument()
    expect(
      within(filter).getByRole('option', {
        name: 'Example Lender, LOAN ••6666',
      }),
    ).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
