import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { jsonResponse, netWorthFixture } from '@/test/fixtures.ts'
import { mockApi, mockFetch, renderApp } from '@/test/render.tsx'

const TOKEN = 'fake-token-for-tests-0123456789abcdef0123'

function card() {
  return screen.getByRole('region', { name: 'Net worth' })
}

describe('NetWorthCard', () => {
  it('shows placeholders, and no money at all, while loading', async () => {
    mockFetch(() => new Promise<Response>(() => {}))
    renderApp({ token: TOKEN })

    const loading = await screen.findByRole('status', {
      name: 'Loading net worth',
    })
    expect(loading).toHaveAttribute('aria-busy', 'true')
    // Nothing that looks like a number (so no flash of $0.00).
    expect(card().textContent).not.toMatch(/\$|\d/)
  })

  it('shows every figure, formatted, with cash and investments separated', async () => {
    mockFetch(() => jsonResponse(netWorthFixture))
    renderApp({ token: TOKEN })

    await screen.findByText('$3,100.00')
    const view = within(card())
    expect(view.getByText('As of Jun 15, 2026')).toBeInTheDocument()

    const row = (label: string) =>
      view.getByText(label, { selector: 'dt span' }).closest('div')!
        .textContent ?? ''
    expect(row('Cash')).toContain('$1,000.00')
    expect(row('Investments')).toContain('$2,500.00')
    expect(row('Total assets')).toContain('$3,500.00')
    expect(row('Credit card balance owed')).toContain('$250.00')
    expect(row('Loans owed')).toContain('$150.00')
    expect(view.queryByText('Credit debt')).toBeNull()
    expect(row('Cash after debt')).toContain('$600.00')
    expect(view.getByText('Assets')).toBeInTheDocument()
    expect(view.queryByText(/Not liquid/)).toBeNull()
  })

  it('shows the investment parts under the total', async () => {
    mockFetch(() => jsonResponse(netWorthFixture))
    renderApp({ token: TOKEN })
    await screen.findByText('$3,100.00')
    const view = within(card())
    const row = (label: string) =>
      view.getByText(label, { selector: 'dt span' }).closest('div')!
        .textContent ?? ''
    expect(row('Liquid investments')).toContain('$1,500.00')
    expect(row('Retirement')).toContain('$800.00')
    expect(row('Other investments')).toContain('$200.00')
  })

  it('shows Liquid and Retirement as headlines', async () => {
    mockFetch(() => jsonResponse(netWorthFixture))
    renderApp({ token: TOKEN })
    await screen.findByText('$3,100.00')
    const group = within(
      within(card()).getByRole('group', { name: 'Liquid and retirement' }),
    )
    // Liquid is cash plus liquid investments (1000 + 1500), not net of debt.
    expect(group.getByText('Liquid').closest('div')!.textContent).toContain(
      '$2,500.00',
    )
    expect(group.getByText('Retirement').closest('div')!.textContent).toContain(
      '$800.00',
    )
  })

  it('does not present brokerage and crypto as cash', async () => {
    mockFetch(() => jsonResponse(netWorthFixture))
    renderApp({ token: TOKEN })
    await screen.findByText('$3,100.00')
    const group = within(
      within(card()).getByRole('group', { name: 'Liquid and retirement' }),
    )
    // The two parts are named separately, with the difference spelled out.
    expect(group.getByText(/Cash \$1,000\.00 available now/)).toBeVisible()
    expect(group.getByText(/\$1,500\.00 in brokerage and crypto/)).toBeVisible()
    expect(group.getByText(/not the same as cash/)).toBeVisible()
    const assets = within(card())
    expect(
      assets.getByText(/Checking and savings, available now/),
    ).toBeVisible()
    expect(assets.getByText(/can be sold, not instant cash/)).toBeVisible()
  })

  it('hides Other investments when it is zero (in any spelling)', async () => {
    for (const zero of ['0.00', '-0.00']) {
      mockFetch(() =>
        jsonResponse({ ...netWorthFixture, investments_other: zero }),
      )
      const { unmount } = renderApp({ token: TOKEN })
      await screen.findByText('$3,100.00')
      expect(within(card()).queryByText('Other investments')).toBeNull()
      expect(within(card()).getByText('Liquid investments')).toBeVisible()
      unmount()
    }
  })

  it('shows what is owed on cards as a positive figure, with the date from the data', async () => {
    mockFetch(() =>
      jsonResponse({
        ...netWorthFixture,
        credit_card_owed: '1234.56',
        credit_card_as_of: '2031-02-03',
      }),
    )
    renderApp({ token: TOKEN })
    await screen.findByText('$3,100.00')
    const view = within(card())
    const row = view
      .getByText('Credit card balance owed', { selector: 'dt span' })
      .closest('div')!
    expect(row.textContent).toContain('$1,234.56')
    expect(row.textContent).not.toContain('-$')
    // The date is formatted from the response, never fixed in the page.
    expect(row.textContent).toContain('Current balance as of Feb 3, 2031')
  })

  it('shows loans on their own row, and hides it when there are none', async () => {
    mockFetch(() => jsonResponse({ ...netWorthFixture, loan_owed: '0.00' }))
    renderApp({ token: TOKEN })
    await screen.findByText('$3,100.00')
    expect(within(card()).queryByText('Loans owed')).toBeNull()
    expect(within(card()).getByText('Credit card balance owed')).toBeVisible()
  })

  it('shows a net credit as a negative figure with an overpaid label', async () => {
    mockFetch(() =>
      jsonResponse({ ...netWorthFixture, credit_card_owed: '-30.00' }),
    )
    renderApp({ token: TOKEN })
    await screen.findByText('$3,100.00')
    const view = within(card())
    const row = view
      .getByText('Credit card balance (overpaid)', { selector: 'dt span' })
      .closest('div')!
    expect(row.textContent).toContain('-$30.00')
    expect(row.textContent).toContain('You have a net credit')
    expect(view.queryByText('Credit card balance owed')).toBeNull()
  })

  it('says there are no credit cards, with no date, when there are none', async () => {
    mockFetch(() =>
      jsonResponse({
        ...netWorthFixture,
        credit_card_owed: '0.00',
        credit_card_as_of: null,
      }),
    )
    renderApp({ token: TOKEN })
    await screen.findByText('$3,100.00')
    const row = within(card())
      .getByText('Credit card balance owed', { selector: 'dt span' })
      .closest('div')!
    expect(row.textContent).toContain('No credit cards')
    expect(row.textContent).toContain('$0.00')
    expect(row.textContent).not.toMatch(/as of/i)
  })

  it('treats a zero-balance card as owing nothing, with its date', async () => {
    mockFetch(() =>
      jsonResponse({ ...netWorthFixture, credit_card_owed: '0.00' }),
    )
    renderApp({ token: TOKEN })
    await screen.findByText('$3,100.00')
    const row = within(card())
      .getByText('Credit card balance owed', { selector: 'dt span' })
      .closest('div')!
    expect(row.textContent).toContain('$0.00')
    expect(row.textContent).toContain('as of')
  })

  it('keeps the old liquid number, now labelled Cash after debt', async () => {
    mockFetch(() => jsonResponse({ ...netWorthFixture, liquid: '123.45' }))
    renderApp({ token: TOKEN })
    await screen.findByText('$3,100.00')
    const view = within(card())
    expect(
      view.getByText('Cash after debt', { selector: 'dt span' }).closest('div')!
        .textContent,
    ).toContain('$123.45')
    expect(view.getByText('Cash minus credit debt')).toBeVisible()
  })

  it('shows large values without losing digits', async () => {
    mockFetch(() =>
      jsonResponse({
        ...netWorthFixture,
        net_worth: '9007199254740993.10',
      }),
    )
    renderApp({ token: TOKEN })
    expect(
      await screen.findByText('$9,007,199,254,740,993.10'),
    ).toBeInTheDocument()
  })

  it('shows a negative net worth with a minus sign', async () => {
    mockFetch(() => jsonResponse({ ...netWorthFixture, net_worth: '-250.00' }))
    renderApp({ token: TOKEN })
    expect(await screen.findByText('-$250.00')).toBeInTheDocument()
  })

  it('notes when some balances are older', async () => {
    mockFetch(() =>
      jsonResponse({
        ...netWorthFixture,
        accounts: [{ ...netWorthFixture.accounts[0], stale: true }],
      }),
    )
    renderApp({ token: TOKEN })
    expect(await screen.findByText(/older than the latest/)).toBeInTheDocument()
  })

  it('shows an empty state when there are no balances yet', async () => {
    mockFetch(() =>
      jsonResponse({
        ...netWorthFixture,
        cash: '0.00',
        investments: '0.00',
        total_assets: '0.00',
        credit_debt: '0.00',
        net_worth: '0.00',
        liquid: '0.00',
        as_of: null,
        accounts: [],
      }),
    )
    renderApp({ token: TOKEN })
    expect(await screen.findByText(/No balances yet/)).toBeInTheDocument()
    expect(within(card()).queryByText('$0.00')).not.toBeInTheDocument()
  })

  it('shows an error with a working retry', async () => {
    let fail = true
    mockApi({
      netWorth: () =>
        fail ? jsonResponse({}, 500) : jsonResponse(netWorthFixture),
    })
    renderApp({ token: TOKEN })

    // Only the net worth card fails; the other cards load.
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Net worth could not be loaded',
    )
    fail = false
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Try again' }))
    expect(await within(card()).findByText('$3,100.00')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('reports a bad response shape instead of rendering it', async () => {
    mockFetch(() => jsonResponse({ ...netWorthFixture, net_worth: 3100 }))
    renderApp({ token: TOKEN })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'unexpected format',
    )
    expect(screen.queryByText(/3,100/)).not.toBeInTheDocument()
  })

  it('reports an unreachable server', async () => {
    mockFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    renderApp({ token: TOKEN })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not reach the server',
    )
  })
})
