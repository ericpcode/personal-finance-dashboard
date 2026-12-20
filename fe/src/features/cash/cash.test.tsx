import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { optionWithSeries } from '@/test/echartsMock.ts'
import {
  cashFixture,
  jsonResponse,
  netWorthFixture,
  summaryFixture,
} from '@/test/fixtures.ts'
import { mockApi, renderApp } from '@/test/render.tsx'
import { DARK_PALETTE, LIGHT_PALETTE } from '@/lib/chartColors.ts'
import { cashFlowOption } from './cashFlowOption.ts'
import { accountTypeLabel, dueText } from './cashText.ts'

const TOKEN = 'fake-token-for-tests-0123456789abcdef0123'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T16:00:00Z'))
})
afterEach(() => vi.useRealTimers())

const region = (name: string) => screen.findByRole('region', { name })
const openCash = () => renderApp({ token: TOKEN, route: '/cash' })
const fail = () => jsonResponse({}, 500)

describe('Cash page', () => {
  it('is reachable from the main navigation', async () => {
    mockApi()
    renderApp({ token: TOKEN })
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    await userEvent
      .setup()
      .click(within(nav).getByRole('link', { name: 'Cash' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Cash' }),
    ).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Cash' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('shows the three sections in order', async () => {
    mockApi()
    openCash()
    await region('Cash accounts')
    const titles = screen
      .getAllByRole('region')
      .map((r) => r.getAttribute('aria-labelledby'))
    expect(titles).toEqual([
      'cash-accounts-title',
      'cash-flow-title',
      'bills-title',
    ])
  })
})

describe('Cash accounts', () => {
  it('shows the total and one row per account with name, institution, type, balance and dates', async () => {
    mockApi()
    openCash()
    const card = await region('Cash accounts')
    expect(
      await within(card).findByText('$1,000.00', { selector: 'p.text-3xl' }),
    ).toBeVisible()
    const list = within(card).getByRole('list', { name: 'Cash accounts' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent('Test Checking')
    expect(rows[0]).toHaveTextContent('Test Bank · Checking · ••0000')
    expect(rows[0]).toHaveTextContent('$1,000.00')
    expect(rows[0]).toHaveTextContent('Balance as of Jun 15, 2026')
    expect(rows[0]).toHaveTextContent('Transactions from Mar 2, 2026')
  })

  it('has the same total as Cash on the Overview', async () => {
    mockApi()
    const first = openCash()
    const cashTotal = await within(await region('Cash accounts')).findByText(
      /^\$[\d,]+\.\d{2}$/,
      { selector: 'p.text-3xl' },
    )
    const onCash = cashTotal.textContent
    first.unmount()

    renderApp({ token: TOKEN })
    const nw = await region('Net worth')
    const row = (await within(nw).findByText('Cash')).closest('div')
    expect(row).toHaveTextContent(onCash ?? 'missing')
    expect(cashFixture.cash).toBe(netWorthFixture.cash)
  })

  it('says when a balance is older than the latest one (in words)', async () => {
    mockApi({
      cash: {
        ...cashFixture,
        accounts: [{ ...cashFixture.accounts[0], stale: true }],
      },
    })
    openCash()
    const card = await region('Cash accounts')
    expect(
      await within(card).findByText('Older than the latest balance'),
    ).toBeVisible()
  })

  it('says when an account has no transactions yet', async () => {
    mockApi({
      cash: {
        ...cashFixture,
        accounts: [
          { ...cashFixture.accounts[0], first_transaction_date: null },
        ],
      },
    })
    openCash()
    const card = await region('Cash accounts')
    expect(await within(card).findByText('No transactions yet')).toBeVisible()
  })

  it('empty states: no accounts, and no balances at all', async () => {
    mockApi({ cash: { ...cashFixture, accounts: [] } })
    const r = openCash()
    expect(
      await within(await region('Cash accounts')).findByText(
        'No checking or savings accounts yet.',
      ),
    ).toBeVisible()
    r.unmount()

    mockApi({
      cash: {
        ...cashFixture,
        as_of: null,
        cash: '0.00',
        accounts: [],
        bills: [],
        cards_owed_total: '0.00',
        cash_after_cards: '0.00',
      },
    })
    openCash()
    const card = await region('Cash accounts')
    expect(await within(card).findByText(/No balances yet/)).toBeInTheDocument()
  })

  it('shows an error with a retry, without breaking the other sections', async () => {
    mockApi({ cash: fail })
    openCash()
    const card = await region('Cash accounts')
    expect(await within(card).findByRole('alert')).toBeInTheDocument()
    expect(
      within(card).getByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument()
    const flow = await region('Monthly cash flow')
    expect(
      await within(flow).findByRole('table', {
        name: 'Money in, money out and net by month',
      }),
    ).toBeInTheDocument()
  })

  it('shows a loading state with no digits', async () => {
    mockApi({ cash: () => new Promise<Response>(() => {}) as never })
    openCash()
    const card = await region('Cash accounts')
    const status = within(card).getByRole('status', {
      name: 'Loading cash accounts',
    })
    expect(status.textContent).toBe('')
  })
})

describe('Monthly cash flow', () => {
  it('charts money in, money out and the net, with a table and the footnote', async () => {
    mockApi()
    openCash()
    const card = await region('Monthly cash flow')
    const table = await within(card).findByRole('table', {
      name: 'Money in, money out and net by month',
    })
    const rows = within(table).getAllByRole('row')
    // Header plus Mar to Jun (empty leading months trimmed).
    expect(rows).toHaveLength(5)
    expect(rows[4]).toHaveTextContent('Jun 2026$2,500.00$1,750.50$749.50')
    expect(
      within(card).getByText(/Months before an account was connected/),
    ).toBeVisible()
    const option = await vi.waitFor(() => {
      const o = optionWithSeries('Net')
      if (!o) throw new Error('chart not drawn yet')
      return o
    })
    const series = option.series as unknown as { name: string; type: string }[]
    expect(series.map((s) => [s.name, s.type])).toEqual([
      ['Money in', 'bar'],
      ['Money out', 'bar'],
      ['Net', 'line'],
    ])
  })

  it('uses the same request as the Overview (last 12 months)', async () => {
    const fetchMock = mockApi()
    openCash()
    await within(await region('Monthly cash flow')).findByRole('table')
    const url = fetchMock.mock.calls
      .map(([u]) => String(u))
      .find((u) => u.includes('/api/summary/monthly'))
    expect(url).toContain('from=2025-07')
    expect(url).toContain('to=2026-06')
  })

  it('has an empty state', async () => {
    mockApi({
      summary: {
        ...summaryFixture,
        months: summaryFixture.months.map((m) => ({
          ...m,
          income: '0.00',
          expenses: '0.00',
          net: '0.00',
        })),
      },
    })
    openCash()
    const card = await region('Monthly cash flow')
    expect(
      await within(card).findByText('No money in or out recorded yet.'),
    ).toBeVisible()
  })
})

describe('Upcoming card bills vs cash', () => {
  it('shows cash on hand, total owed, and cash after paying all card balances', async () => {
    mockApi()
    openCash()
    const card = await region('Upcoming card bills vs cash')
    const after = (
      await within(card).findByText('Cash after paying all card balances')
    ).closest('div')
    expect(after).toHaveTextContent('-$250.10')
    expect(after).toHaveTextContent('more than the cash on hand')
    expect(
      within(card).getByText('Total balance owed on cards').closest('div'),
    ).toHaveTextContent('$1,250.10')
    expect(
      within(card).getByText('Cash on hand').closest('div'),
    ).toHaveTextContent('$1,000.00')
  })

  it('lists cards in due-date order with the running remainder from the API', async () => {
    mockApi()
    openCash()
    const card = await region('Upcoming card bills vs cash')
    const list = await within(card).findByRole('list', {
      name: 'Cards that owe a balance, in due-date order',
    })
    const rows = within(list).getAllByRole('listitem')
    expect(
      rows.map(
        (r) =>
          within(r).getByText(/^Test/, { selector: 'p.font-medium' })
            .textContent,
      ),
    ).toEqual(['Test Card', 'Test Later Card', 'Test No Day Card'])
    expect(rows[0]).toHaveTextContent('Due Jun 18, 2026 (in 3 days)')
    expect(rows[0]).toHaveTextContent('Balance owed $250.00')
    expect(rows[0]).toHaveTextContent('Cash left after: $750.00')
    expect(rows[1]).toHaveTextContent('Cash left after: -$150.05 (short)')
    expect(rows[2]).toHaveTextContent('No due date set')
    expect(rows[2]).toHaveTextContent('Cash left after: -$250.10 (short)')
    // Never called a payment due: there are no statement amounts.
    expect(card).not.toHaveTextContent(/payment due/i)
  })

  it('marks a card due soon in words, not only color', async () => {
    mockApi()
    openCash()
    const card = await region('Upcoming card bills vs cash')
    const soon = await within(card).findByText(/Due Jun 18, 2026/)
    expect(soon).toHaveAttribute('data-due-soon', 'true')
    expect(soon).toHaveTextContent('(in 3 days)')
  })

  it('has the notes: current balances, overpaid cards, an illustration only', async () => {
    mockApi()
    openCash()
    const card = await region('Upcoming card bills vs cash')
    expect(
      await within(card).findByText(
        /current balances, including recent charges that are not yet due, so the statement amount due may be lower/,
      ),
    ).toBeVisible()
    expect(
      within(card).getByText(
        /overpaid \(credit\) balance are left out of the owed total/,
      ),
    ).toBeVisible()
    expect(
      within(card).getByText(/An illustration only.*no income assumed/),
    ).toBeVisible()
    expect(card).not.toHaveTextContent(/\brent\b/i)
  })

  it('has an empty state when no card owes anything', async () => {
    mockApi({
      cash: {
        ...cashFixture,
        bills: [],
        cards_owed_total: '0.00',
        cash_after_cards: cashFixture.cash,
      },
    })
    openCash()
    const card = await region('Upcoming card bills vs cash')
    expect(
      await within(card).findByText('No credit card balances owed right now.'),
    ).toBeVisible()
    expect(
      within(card)
        .getByText('Cash after paying all card balances')
        .closest('div'),
    ).toHaveTextContent('$1,000.00')
  })
})

describe('cashText', () => {
  it('words due dates and missing due days', () => {
    expect(dueText({ next_due_date: null, days_until_due: null })).toBe(
      'No due date set',
    )
    expect(dueText({ next_due_date: '2026-06-15', days_until_due: 0 })).toBe(
      'Due today, Jun 15, 2026',
    )
    expect(dueText({ next_due_date: '2026-06-16', days_until_due: 1 })).toBe(
      'Due Jun 16, 2026 (in 1 day)',
    )
  })

  it('labels account types', () => {
    expect(accountTypeLabel('checking')).toBe('Checking')
    expect(accountTypeLabel('savings')).toBe('Savings')
  })
})

describe('cashFlowOption', () => {
  const months = summaryFixture.months.slice(2)
  type Opt = {
    series: {
      name: string
      data: unknown[]
      lineStyle?: { type?: string }
      itemStyle?: { decal?: unknown; color?: string }
    }[]
    tooltip: { formatter: (p: unknown) => string }
  }

  it('does not rely on color alone: striped money out, dashed net line', () => {
    const o = cashFlowOption(months, LIGHT_PALETTE) as unknown as Opt
    expect(o.series[1]?.itemStyle?.decal).toBeDefined()
    expect(o.series[2]?.lineStyle?.type).toBe('dashed')
  })

  it('writes tooltip money from the original strings', () => {
    const o = cashFlowOption(months, LIGHT_PALETTE) as unknown as Opt
    expect(o.tooltip.formatter([{ dataIndex: 3 }])).toBe(
      'Jun 2026<br/>Money in: $2,500.00<br/>Money out: $1,750.50<br/>Net: $749.50',
    )
  })

  it('uses the theme palette in light and dark', () => {
    for (const palette of [LIGHT_PALETTE, DARK_PALETTE]) {
      const o = cashFlowOption(months, palette) as unknown as Opt
      expect(o.series.map((s) => s.itemStyle?.color)).toEqual([
        palette.income,
        palette.spending,
        palette.netWorth,
      ])
    }
  })
})
