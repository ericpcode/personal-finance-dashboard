import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  accountsResponseSchema,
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
})
