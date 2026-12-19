import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { AccountsResponse, Holdings } from '@/api/schemas.ts'
import { jsonResponse } from '@/test/fixtures.ts'
import { charts, optionWithSeries } from '@/test/echartsMock.ts'
import { mockFetch, renderApp } from '@/test/render.tsx'

const TOKEN = 'fake-token-for-tests-0123456789abcdef0123'

type Position = Holdings['accounts'][number]['positions'][number]
const pos = (symbol: string, over: Partial<Position> = {}): Position => ({
  symbol,
  security_name: `${symbol} Corp`,
  security_type: 'equity',
  quantity: '10.00000000',
  price: '100.00000000',
  market_value: '1000.00',
  cost_basis: null,
  price_as_of: null,
  ...over,
})

const BROKERAGE = {
  account_id: 'acct-1',
  account_name: 'Test Brokerage Individual',
  institution: 'Test Brokerage',
  account_type: 'brokerage' as const,
  as_of: '2026-06-15',
  // Fake times. Mixed price times: the header falls back to the sync time.
  synced_at: '2026-06-15T10:05:00.000Z',
  prices_as_of: null,
  total_market_value: '1610.00',
  unpriced: 1,
  positions: [
    pos('AAA', {
      market_value: '1000.00',
      price_as_of: '2026-06-15T18:45:00.000Z',
    }),
    pos('BBB', {
      quantity: '123456789012345678901234567890.12345678',
      price: '0.00000001',
      market_value: '610.00',
    }),
    pos('NOPRICE', { price: null, market_value: null }),
  ],
}
const CRYPTO = {
  account_id: 'acct-2',
  account_name: 'Test Wallet',
  institution: 'Test Exchange',
  account_type: 'crypto' as const,
  as_of: '2026-06-14',
  synced_at: '2026-06-14T10:05:00.000Z',
  prices_as_of: '2026-06-15T03:30:00.000Z',
  total_market_value: '300.00',
  unpriced: 0,
  positions: [
    pos('COIN', {
      security_name: 'Test Coin',
      security_type: 'cryptocurrency',
      quantity: '0.12345678',
      price: '2430.12000000',
      market_value: '300.00',
      price_as_of: '2026-06-15T03:30:00.000Z',
    }),
  ],
}
const HOLDINGS: Holdings = {
  total_market_value: '1910.00',
  accounts: [BROKERAGE, CRYPTO],
}
const ACCOUNTS: AccountsResponse = {
  accounts: [
    {
      id: 'acct-1',
      name: 'Test Brokerage Individual',
      bank_name: 'Test Brokerage Individual',
      type: 'brokerage',
      institution: 'Test Brokerage',
      last4: '1234',
      is_active: true,
      balance: '2500.00',
      balance_as_of: '2026-06-15',
      bucket: 'investments',
    },
    {
      id: 'acct-2',
      name: 'Test Wallet',
      bank_name: 'Test Wallet',
      type: 'crypto',
      institution: 'Test Exchange',
      last4: null,
      is_active: true,
      balance: null,
      balance_as_of: null,
      bucket: 'investments',
    },
  ],
}

function fakeApi(
  holdings: unknown | (() => Response) = HOLDINGS,
  accounts: unknown | (() => Response) = ACCOUNTS,
) {
  const answer = (v: unknown) =>
    typeof v === 'function' ? (v as () => Response)() : jsonResponse(v)
  return mockFetch((url) => {
    const path = url.split('?')[0]
    if (path === '/api/holdings') return answer(holdings)
    if (path === '/api/accounts') return answer(accounts)
    return jsonResponse({}, 404)
  })
}
const open = () => renderApp({ token: TOKEN, route: '/holdings' })
const group = (name: RegExp | string) => screen.findByRole('region', { name })

describe('Holdings page: groups', () => {
  it('has one group per account, labeled with institution and last four', async () => {
    fakeApi()
    open()
    expect(await group('Test Brokerage Individual ••1234')).toBeVisible()
    // No last four known for the second account: no mask.
    expect(await group('Test Exchange, Test Wallet')).toBeVisible()
  })

  it('shows the API values as given: group value and total', async () => {
    fakeApi()
    open()
    const g = await group(/Test Brokerage Individual/)
    expect(within(g).getByText('$1,610.00')).toBeVisible()
    expect(screen.getByText('$1,910.00')).toBeVisible()
  })

  it('labels the sync time when the prices have no single time', async () => {
    fakeApi()
    open()
    const g = await group(/Test Brokerage Individual/)
    const time = within(g).getByText('Jun 15, 2026, 6:05 AM EDT')
    expect(time.tagName).toBe('TIME')
    expect(time).toHaveAttribute('datetime', '2026-06-15T10:05:00.000Z')
    expect(time.parentElement?.textContent).toBe(
      'Last synced Jun 15, 2026, 6:05 AM EDT',
    )
    expect(within(g).queryByText(/Prices as of/)).toBeNull()
  })

  it('labels the price time when every price has one, in local time', async () => {
    fakeApi()
    open()
    const crypto = await group(/Test Wallet/)
    // 03:30 UTC on Jun 15 is still Jun 14 in New York.
    const time = within(crypto).getByText('Jun 14, 2026, 11:30 PM EDT', {
      selector: 'h2 time',
    })
    expect(time).toHaveAttribute('datetime', '2026-06-15T03:30:00.000Z')
    expect(time.parentElement?.textContent).toBe(
      'Prices as of Jun 14, 2026, 11:30 PM EDT',
    )
    expect(within(crypto).queryByText(/Last synced/)).toBeNull()
    // One price time for the whole account: no per-row times.
    expect(within(crypto).queryByText(/Price as of/)).toBeNull()
  })

  it('shows each price’s time only where the times differ', async () => {
    fakeApi()
    open()
    const g = await group(/Test Brokerage Individual/)
    const rowTime = within(g).getByText('Jun 15, 2:45 PM EDT')
    expect(rowTime.tagName).toBe('TIME')
    expect(rowTime).toHaveAttribute('datetime', '2026-06-15T18:45:00.000Z')
    expect(within(g).getAllByText('Price as of')).toHaveLength(1)
  })

  it('collapses and expands, open by default', async () => {
    fakeApi()
    open()
    const g = await group(/Test Brokerage Individual/)
    const toggle = within(g).getByRole('button', {
      name: /Test Brokerage Individual/,
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(within(g).getByRole('table')).toBeVisible()

    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(g).queryByRole('table')).toBeNull()
    // The other group is unaffected, and the value stays visible when closed.
    expect(within(await group(/Test Wallet/)).getByRole('table')).toBeVisible()
    expect(within(g).getByText('$1,610.00')).toBeVisible()

    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(within(g).getByRole('table')).toBeVisible()
  })

  it('ties the button to its panel', async () => {
    fakeApi()
    open()
    const g = await group(/Test Brokerage Individual/)
    const toggle = within(g).getByRole('button', { name: /Brokerage/ })
    const panel = document.getElementById(
      toggle.getAttribute('aria-controls') ?? '',
    )
    expect(panel).not.toBeNull()
    expect(panel).toContainElement(within(g).getByRole('table'))
  })
})

describe('Holdings page: positions', () => {
  it('formats quantity and price from the strings', async () => {
    fakeApi()
    open()
    const g = await group(/Test Brokerage Individual/)
    const aaa = within(g).getByRole('row', { name: /AAA Corp/ })
    expect(within(aaa).getByText('10')).toBeVisible()
    expect(within(aaa).getByText('$100.00')).toBeVisible()
    expect(within(aaa).getByText('$1,000.00')).toBeVisible()
    expect(within(aaa).getByText('Stock')).toBeVisible()

    const crypto = within(await group(/Test Wallet/)).getByRole('row', {
      name: /Test Coin/,
    })
    expect(within(crypto).getByText('0.12345678')).toBeVisible()
    expect(within(crypto).getByText('$2,430.12')).toBeVisible()
    expect(within(crypto).getByText('Crypto')).toBeVisible()
  })

  it('keeps every digit of a huge quantity and a tiny price', async () => {
    fakeApi()
    open()
    const g = await group(/Test Brokerage Individual/)
    const bbb = within(g).getByRole('row', { name: /BBB Corp/ })
    expect(
      within(bbb).getByText('123,456,789,012,345,678,901,234,567,890.12345678'),
    ).toBeVisible()
    expect(within(bbb).getByText('$0.00000001')).toBeVisible()
  })

  it('shows a dash, never NaN or zero, for a missing price and value', async () => {
    fakeApi()
    open()
    const g = await group(/Test Brokerage Individual/)
    const row = within(g).getByRole('row', { name: /NOPRICE Corp/ })
    expect(within(row).getAllByText('—')).toHaveLength(2)
    expect(within(row).getByText('No price')).toBeInTheDocument()
    expect(within(row).getByText('No market value')).toBeInTheDocument()
    expect(row.textContent).not.toMatch(/NaN|\$0\.00|undefined/)
    expect(
      within(g).getByText(
        /1 position has no price and isn’t in the holdings value/,
      ),
    ).toBeVisible()
  })

  it('falls back to the ticker, and hides ID: symbols', async () => {
    fakeApi({
      total_market_value: '5.00',
      accounts: [
        {
          ...BROKERAGE,
          unpriced: 0,
          positions: [
            pos('TICK', { security_name: null, market_value: '2.00' }),
            pos('ID:abc123', { security_name: null, market_value: '3.00' }),
          ],
        },
      ],
    })
    open()
    const g = await group(/Test Brokerage/)
    expect(within(g).getByRole('row', { name: /TICK/ })).toBeVisible()
    expect(within(g).getByText('Unnamed security')).toBeVisible()
    expect(g.textContent).not.toContain('ID:abc123')
  })
})

describe('Holdings page: balance', () => {
  it('shows the balance beside the holdings value, with the cash note', async () => {
    fakeApi()
    open()
    const g = await group(/Test Brokerage Individual/)
    expect(within(g).getByText('Holdings value')).toBeVisible()
    expect(within(g).getByText('Account balance')).toBeVisible()
    expect(within(g).getByText('$2,500.00')).toBeVisible()
    expect(
      screen.getByText(
        /brokerage cash is part of the balance but not of the holdings/,
      ),
    ).toBeVisible()
    // No balance for the second account: no figure for it, and no difference.
    const crypto = await group(/Test Wallet/)
    expect(within(crypto).queryByText('Account balance')).toBeNull()
    expect(screen.queryByText(/\$890\.00/)).toBeNull()
  })

  it('works without accounts: plain label, no balance, no note', async () => {
    fakeApi(HOLDINGS, () => jsonResponse({}, 500))
    open()
    const g = await group('Test Brokerage Individual')
    expect(within(g).queryByText('Account balance')).toBeNull()
    expect(screen.queryByText(/brokerage cash/)).toBeNull()
    expect(within(g).getByText('$1,610.00')).toBeVisible()
  })

  it('says these accounts are not cash, without calling them all illiquid', async () => {
    fakeApi()
    open()
    expect(await screen.findByText(/They are not cash/)).toBeVisible()
    expect(screen.queryByText(/not liquid/i)).toBeNull()
  })
})

describe('Holdings page: chart', () => {
  it('charts the largest positions with a hidden data table', async () => {
    fakeApi()
    open()
    await waitFor(() => expect(optionWithSeries('Market value')).toBeDefined())
    const o = optionWithSeries('Market value')!
    const y = (o as unknown as { yAxis: { data: string[] } }).yAxis.data
    // 4 positions, 1 without a market value.
    expect(y).toEqual(['AAA', 'BBB', 'COIN'])
    expect(o.series[0].data).toHaveLength(3)

    const table = screen.getByRole('table', {
      name: 'Largest holdings by market value',
    })
    expect(table.closest('.sr-only')).not.toBeNull()
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(4)
    expect(within(rows[1]).getByText('$1,000.00')).toBeInTheDocument()
    expect(
      within(rows[1]).getByText('Test Brokerage Individual ••1234'),
    ).toBeInTheDocument()
  })

  it('shows 10 of 12, says how many are not shown, and adds nothing up', async () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      pos(`P${String(i).padStart(2, '0')}`, { market_value: `${100 + i}.00` }),
    )
    fakeApi({
      total_market_value: '999999.00',
      accounts: [{ ...BROKERAGE, unpriced: 0, positions: many }],
    })
    open()
    await waitFor(() => expect(optionWithSeries('Market value')).toBeDefined())
    const y = (
      optionWithSeries('Market value') as unknown as {
        yAxis: { data: string[] }
      }
    ).yAxis.data
    expect(y).toHaveLength(10)
    expect(y[0]).toBe('P11')
    expect(
      screen.getByText(
        'Showing the 10 largest of 12 priced positions; 2 smaller positions aren’t shown.',
      ),
    ).toBeVisible()
    expect(screen.queryByText(/Other/)).toBeNull()
    expect(screen.queryByText(/%/)).toBeNull()
    // The page total is the API's.
    expect(screen.getByText('$999,999.00')).toBeVisible()
  })

  it('mentions positions it cannot rank', async () => {
    fakeApi()
    open()
    expect(
      await screen.findByText(/1 position has no price and can’t be ranked/),
    ).toBeVisible()
  })

  it('has no chart when nothing is priced', async () => {
    fakeApi({
      total_market_value: '0.00',
      accounts: [
        {
          ...BROKERAGE,
          total_market_value: '0.00',
          unpriced: 1,
          positions: [pos('NOPRICE', { price: null, market_value: null })],
        },
      ],
    })
    open()
    await group(/Test Brokerage/)
    expect(charts).toHaveLength(0)
    expect(screen.queryByText('Largest holdings')).toBeNull()
  })
})

describe('Holdings page: states', () => {
  it('shows a placeholder with no digits while loading', async () => {
    fakeApi(() => new Promise<Response>(() => {}) as unknown as Response)
    open()
    const loading = await screen.findByRole('status', {
      name: 'Loading holdings',
    })
    expect(loading.textContent).toBe('')
  })

  it('shows the empty state', async () => {
    fakeApi({ total_market_value: '0.00', accounts: [] })
    open()
    expect(
      await screen.findByText(
        'No holdings yet. They appear after the first investments sync.',
      ),
    ).toBeVisible()
    expect(charts).toHaveLength(0)
  })

  it('shows an error with Try again, which loads the data', async () => {
    let fail = true
    fakeApi(() => (fail ? jsonResponse({}, 500) : jsonResponse(HOLDINGS)))
    open()
    expect(
      await screen.findByText(/Holdings could not be loaded/),
    ).toBeVisible()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await group('Test Brokerage Individual ••1234')).toBeVisible()
  })
})

describe('Holdings page: no arithmetic', () => {
  const sources = import.meta.glob('./*.{ts,tsx}', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>

  it('never uses sumMoney or a string-to-number conversion', () => {
    const files = Object.entries(sources).filter(
      ([name]) => !name.includes('.test.'),
    )
    expect(files.length).toBeGreaterThan(5)
    for (const [name, text] of files) {
      expect(text, name).not.toMatch(/sumMoney/)
      expect(text, name).not.toMatch(/\b(Number|parseFloat|parseInt)\s*\(/)
      expect(text, name).not.toMatch(/\bNumber\.parse/)
    }
  })

  it('only the chart option converts, through toChartNumber', () => {
    const users = Object.entries(sources)
      .filter(([name]) => !name.includes('.test.'))
      .filter(([, text]) => text.includes('toChartNumber('))
      .map(([name]) => name)
    expect(users).toEqual(['./holdingsOption.ts'])
  })
})
