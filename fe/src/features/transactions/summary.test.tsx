import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TransactionSummary } from '@/api/schemas.ts'
import { jsonResponse } from '@/test/fixtures.ts'
import { mockFetch, paramsOf, renderApp } from '@/test/render.tsx'
import { hasSummaryFilters } from './filters.ts'
import { exclusionText, netText } from './summaryText.ts'

const TOKEN = 'fake-token-for-tests-0123456789abcdef0123'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T16:00:00Z'))
})
afterEach(() => vi.useRealTimers())

const SUMMARY: TransactionSummary = {
  basis: 'income_expense',
  count: 120,
  money_in: '1000000001000.01',
  money_out: '1000000000023.99',
  net: '976.02',
  excluded_pending: 1,
  excluded_transfers: 2,
}

const ROW = {
  id: 't-001',
  date: '2026-06-10',
  amount: '-12.50',
  description: 'FAKE SHOP',
  merchant: null,
  account_id: 'acc-1',
  account_name: 'Test Checking',
  account_institution: 'Test Bank',
  account_last4: '1111',
  category_id: null,
  category_name: null,
  category_source: null,
  flow_type: 'expense',
  pending: false,
}

type SummaryHandler = (
  params: Record<string, string>,
) => Response | Promise<Response>

/** A fake API: one row per list page (with more to load) and a summary. */
function fakeApi(onSummary: SummaryHandler = () => jsonResponse(SUMMARY)) {
  return mockFetch((url) => {
    const path = url.split('?')[0]
    if (path === '/api/accounts') return jsonResponse({ accounts: [] })
    if (path === '/api/categories') return jsonResponse({ categories: [] })
    if (path === '/api/transactions') {
      return jsonResponse({ items: [ROW], next_cursor: 'next' })
    }
    if (path === '/api/transactions/summary') return onSummary(paramsOf(url))
    return jsonResponse({}, 404)
  })
}
const summaryCalls = (m: ReturnType<typeof fakeApi>) =>
  m.mock.calls
    .map(([u]) => String(u))
    .filter((u) => u.split('?')[0] === '/api/transactions/summary')

const open = (query: string) =>
  renderApp({ token: TOKEN, route: `/transactions${query}` })
const summaryRegion = () =>
  screen.findByRole('region', { name: 'Totals for the filtered transactions' })
const figure = (region: HTMLElement, label: string) =>
  within(region).getByText(label).closest('div')

describe('filtered totals bar', () => {
  it('is hidden, and not fetched, with no filters', async () => {
    const api = fakeApi()
    open('')
    await screen.findByText('FAKE SHOP')
    expect(
      screen.queryByRole('region', {
        name: 'Totals for the filtered transactions',
      }),
    ).toBeNull()
    expect(summaryCalls(api)).toEqual([])
  })

  it('treats a custom range with no dates as all dates (no totals)', async () => {
    const api = fakeApi()
    open('?range=custom')
    await screen.findByText('FAKE SHOP')
    expect(summaryCalls(api)).toEqual([])
  })

  it('shows net first, money in and out, the count and the exclusions', async () => {
    fakeApi()
    open('?flow=expense')
    const region = await summaryRegion()
    await within(region).findByText('+$976.02 net in')
    expect(figure(region, 'Net')).toHaveTextContent('+$976.02 net in')
    expect(figure(region, 'Money in (incl. refunds)')).toHaveTextContent(
      '$1,000,000,001,000.01',
    )
    expect(figure(region, 'Money out (before refunds)')).toHaveTextContent(
      '$1,000,000,000,023.99',
    )
    expect(figure(region, 'Transactions')).toHaveTextContent('120 counted')
    expect(region).toHaveTextContent('Excludes 2 transfers and 1 pending.')
  })

  it('covers the whole set: sends the filters only, never limit or cursor', async () => {
    const api = fakeApi()
    open('?range=this-month&flow=expense')
    const region = await summaryRegion()
    await within(region).findByText('120 counted')
    expect(paramsOf(summaryCalls(api)[0])).toEqual({
      from: '2026-06-01',
      to: '2026-06-15',
      flow_type: 'expense',
    })
    // Loading more rows does not ask again: the totals already cover them.
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await waitFor(() =>
      expect(screen.getAllByText('FAKE SHOP')).toHaveLength(2),
    )
    expect(summaryCalls(api)).toHaveLength(1)
  })

  it('announces the totals politely once they arrive', async () => {
    fakeApi()
    open('?flow=expense')
    const region = await summaryRegion()
    const live = region.querySelector('[aria-live="polite"]')
    expect(live).not.toBeNull()
    await waitFor(() =>
      expect(live).toHaveTextContent(
        'Filtered totals: net +$976.02 net in, Money in (incl. refunds) $1,000,000,001,000.01, Money out (before refunds) $1,000,000,000,023.99, 120 counted. Excludes 2 transfers and 1 pending.',
      ),
    )
  })

  it('never shows the previous filter total while the next one loads', async () => {
    let release: (r: Response) => void = () => {}
    fakeApi((params) =>
      params.flow_type === 'income'
        ? new Promise<Response>((resolve) => {
            release = resolve
          })
        : jsonResponse(SUMMARY),
    )
    open('?flow=expense')
    const region = await summaryRegion()
    await within(region).findByText('120 counted')

    await userEvent.selectOptions(screen.getByLabelText('Type'), 'income')
    const next = await summaryRegion()
    await waitFor(() => expect(next).not.toHaveTextContent('120 counted'))
    expect(next).not.toHaveTextContent('$976.02')
    expect(within(next).getByRole('status')).toHaveTextContent('Loading totals')
    expect(next.querySelector('[aria-live="polite"]')).toHaveTextContent('')

    release(
      jsonResponse({
        ...SUMMARY,
        count: 3,
        money_in: '30.00',
        money_out: '0.00',
        net: '30.00',
        excluded_pending: 0,
        excluded_transfers: 0,
      }),
    )
    expect(await within(next).findByText('3 counted')).toBeInTheDocument()
    expect(next).toHaveTextContent(
      'No transfers or pending transactions left out.',
    )
  })

  it('shows an error in place, with a retry that recovers', async () => {
    let fail = true
    fakeApi(() => (fail ? jsonResponse({}, 500) : jsonResponse(SUMMARY)))
    open('?flow=expense')
    const region = await summaryRegion()
    const alert = await within(region).findByRole('alert')
    expect(alert).toHaveTextContent(/Filtered totals/)
    // The table is unaffected.
    expect(screen.getByText('FAKE SHOP')).toBeInTheDocument()
    fail = false
    await userEvent.click(
      within(alert).getByRole('button', { name: 'Try again' }),
    )
    expect(await within(region).findByText('120 counted')).toBeInTheDocument()
  })

  it('shows zeros and 0 counted for a filter that matches nothing', async () => {
    fakeApi(() =>
      jsonResponse({
        basis: 'income_expense',
        count: 0,
        money_in: '0.00',
        money_out: '0.00',
        net: '0.00',
        excluded_pending: 0,
        excluded_transfers: 0,
      }),
    )
    open('?account=acc-9')
    const region = await summaryRegion()
    expect(await within(region).findByText('0 counted')).toBeInTheDocument()
    expect(figure(region, 'Net')).toHaveTextContent('$0.00')
  })

  it('labels transfer totals as moves between your own accounts', async () => {
    fakeApi(() =>
      jsonResponse({
        basis: 'transfer',
        count: 2,
        money_in: '500.00',
        money_out: '500.00',
        net: '0.00',
        excluded_pending: 1,
        excluded_transfers: 0,
      }),
    )
    open('?flow=transfer')
    const region = await summaryRegion()
    expect(await within(region).findByText('2 counted')).toBeInTheDocument()
    expect(figure(region, 'Moved in')).toHaveTextContent('$500.00')
    expect(figure(region, 'Moved out')).toHaveTextContent('$500.00')
    expect(region).toHaveTextContent(
      'Transfers: moves between your own accounts, not income or spending.',
    )
    expect(region).toHaveTextContent('Excludes 1 pending.')
    expect(region).not.toHaveTextContent('Money in')
  })
})

describe('summary text helpers', () => {
  it('signs the net in words, not color', () => {
    expect(netText('12.30')).toBe('+$12.30 net in')
    expect(netText('-12.30')).toBe('-$12.30 net out')
    expect(netText('0.00')).toBe('$0.00')
  })

  it('names only the exclusions that are not zero', () => {
    const base = { ...SUMMARY, excluded_pending: 0, excluded_transfers: 0 }
    expect(exclusionText({ ...base, excluded_transfers: 1 })).toBe(
      'Excludes 1 transfer.',
    )
    expect(exclusionText({ ...base, excluded_pending: 3 })).toBe(
      'Excludes 3 pending.',
    )
  })

  it('shows totals for any filter except all dates', () => {
    expect(hasSummaryFilters({})).toBe(false)
    expect(hasSummaryFilters({ range: 'custom' })).toBe(false)
    expect(hasSummaryFilters({ range: 'custom', from: '2026-01-01' })).toBe(
      true,
    )
    expect(hasSummaryFilters({ range: '30d' })).toBe(true)
    expect(hasSummaryFilters({ account: 'acc-1' })).toBe(true)
    expect(hasSummaryFilters({ category: 'uncategorized' })).toBe(true)
    expect(hasSummaryFilters({ flow: 'transfer' })).toBe(true)
  })
})
