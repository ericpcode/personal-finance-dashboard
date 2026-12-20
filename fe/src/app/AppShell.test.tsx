import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { jsonResponse, netWorthFixture } from '@/test/fixtures.ts'
import { mockFetch, renderApp } from '@/test/render.tsx'

const TOKEN = 'fake-token-for-tests-0123456789abcdef0123'

describe('AppShell', () => {
  it('has the main navigation, with Chat disabled', async () => {
    mockFetch(() => jsonResponse(netWorthFixture))
    renderApp({ token: TOKEN })
    const nav = await screen.findByRole('navigation', { name: 'Main' })

    for (const name of [
      'Overview',
      'Cash',
      'Transactions',
      'Spending',
      'Holdings',
    ]) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument()
    }
    expect(within(nav).getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    // Chat is not a link and says it is coming later.
    expect(
      within(nav).queryByRole('link', { name: /Chat/ }),
    ).not.toBeInTheDocument()
    const chat = within(nav).getByText('Chat').closest('[aria-disabled]')
    expect(chat).toHaveAttribute('aria-disabled', 'true')
    expect(within(nav).getByText('coming later')).toBeInTheDocument()
  })

  it('opens the real Holdings page, not a stub', async () => {
    mockFetch(() => jsonResponse({ total_market_value: '0.00', accounts: [] }))
    renderApp({ token: TOKEN })
    await userEvent
      .setup()
      .click(await screen.findByRole('link', { name: 'Holdings' }))
    expect(
      await screen.findByRole('heading', { name: 'Holdings' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Coming soon.')).not.toBeInTheDocument()
    expect(await screen.findByText(/No holdings yet/)).toBeInTheDocument()
  })

  it('opens the real Transactions page, not a stub', async () => {
    mockFetch(() => jsonResponse(netWorthFixture))
    renderApp({ token: TOKEN })
    await userEvent
      .setup()
      .click(await screen.findByRole('link', { name: 'Transactions' }))
    expect(
      await screen.findByRole('heading', { name: 'Transactions' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Coming soon.')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Filters' })).toBeInTheDocument()
  })

  it('sends unknown paths to the overview', async () => {
    mockFetch(() => jsonResponse(netWorthFixture))
    renderApp({ token: TOKEN, route: '/nope' })
    expect(
      await screen.findByRole('heading', { name: 'Overview' }),
    ).toBeInTheDocument()
  })

  it('has a skip link and a labelled main landmark', async () => {
    mockFetch(() => jsonResponse(netWorthFixture))
    renderApp({ token: TOKEN })
    expect(
      await screen.findByRole('link', { name: 'Skip to content' }),
    ).toHaveAttribute('href', '#main')
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
  })

  it('does not show the demo banner for real data', async () => {
    mockFetch(() => jsonResponse(netWorthFixture))
    renderApp({ token: TOKEN })
    await screen.findByRole('heading', { name: 'Overview' })
    expect(screen.queryByText(/Demo data/)).not.toBeInTheDocument()
  })
})
