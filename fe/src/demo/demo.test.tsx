import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  accountsResponseSchema,
  categoriesResponseSchema,
  holdingsSchema,
  monthlySummarySchema,
  netWorthHistorySchema,
  netWorthSchema,
  spendingSchema,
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

describe('demo mode', () => {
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
    expect(await netWorthCard('$56,250.00')).toBeInTheDocument()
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
    expect(await netWorthCard('$56,250.00')).toBeInTheDocument()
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
    // Filters run against the demo client.
    await user.selectOptions(screen.getByLabelText('Category'), 'uncategorized')
    expect(await screen.findByText(/transactions? loaded/)).toBeInTheDocument()
    for (const row of await screen.findAllByRole('rowheader')) {
      expect(row.textContent).not.toMatch(/^TRANSFER/)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
