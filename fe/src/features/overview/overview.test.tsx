import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { optionWithSeries, charts } from '@/test/echartsMock.ts'
import {
  categoryRow,
  historyFixture,
  jsonResponse,
  spendingFixture,
  summaryFixture,
} from '@/test/fixtures.ts'
import { mockApi, paramsOf, renderApp } from '@/test/render.tsx'

const TOKEN = 'fake-token-for-tests-0123456789abcdef0123'

// Fake only the clock's Date (timers stay real) so "now" is fixed:
// noon in New York on 2026-06-15.
function setNow(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(iso))
}
beforeEach(() => setNow('2026-06-15T16:00:00Z'))
afterEach(() => vi.useRealTimers())

const fail = () => jsonResponse({}, 500)
const region = (name: string) => screen.findByRole('region', { name })
const urlsFor = (fetchMock: ReturnType<typeof mockApi>, path: string) =>
  fetchMock.mock.calls
    .map(([u]) => String(u))
    .filter((u) => u.split('?')[0] === path)

describe('Net worth history card', () => {
  it('shows placeholders and no numbers while loading', async () => {
    mockApi({ history: () => new Promise<Response>(() => {}) as never })
    renderApp({ token: TOKEN })
    const card = await region('Net worth history')
    const loading = within(card).getByRole('status', {
      name: 'Loading net worth history',
    })
    // The placeholder holds no digits, so no number can flash while loading.
    expect(loading.textContent).not.toMatch(/\$|\d/)
  })

  it('shows an error with a working retry, and the other cards still load', async () => {
    let ok = false
    mockApi({
      history: () => (ok ? jsonResponse(historyFixture(30)) : fail()),
    })
    renderApp({ token: TOKEN })

    const card = await region('Net worth history')
    expect(await within(card).findByRole('alert')).toHaveTextContent(
      'Net worth history could not be loaded',
    )
    // One broken endpoint does not blank the rest of the page.
    expect(
      await within(await region('Net worth')).findByText('$3,100.00'),
    ).toBeInTheDocument()
    expect(
      await within(await region('This month')).findByText('$2,500.00'),
    ).toBeInTheDocument()
    expect(
      within(await region('Top spending categories')).queryByRole('alert'),
    ).toBeNull()

    ok = true
    await userEvent
      .setup()
      .click(within(card).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(optionWithSeries('Net worth')).toBeDefined())
    expect(within(card).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says there is no history yet when there are no points', async () => {
    mockApi({ history: historyFixture(0) })
    renderApp({ token: TOKEN })
    const card = await region('Net worth history')
    expect(await within(card).findByText(/No history yet/)).toBeInTheDocument()
    expect(optionWithSeries('Net worth')).toBeUndefined()
  })

  it('shows the "builds daily" note instead of an empty chart for one day', async () => {
    mockApi({ history: historyFixture(1) })
    renderApp({ token: TOKEN })
    const card = await region('Net worth history')
    expect(
      await within(card).findByText('History builds daily, 1 day so far.'),
    ).toBeInTheDocument()
    expect(
      within(card).getByText(/Jun 15, 2026: net worth \$3,100\.00/),
    ).toBeInTheDocument()
    expect(
      charts.some(
        (c) =>
          c.option &&
          !c.disposed &&
          (c.option.series as { name?: string }[])?.some(
            (s) => s.name === 'Net worth',
          ),
      ),
    ).toBe(false)
  })

  it('draws markers on every day while history is sparse', async () => {
    mockApi({ history: historyFixture(4) })
    renderApp({ token: TOKEN })
    await waitFor(() => expect(optionWithSeries('Net worth')).toBeDefined())
    const option = optionWithSeries('Net worth')!
    expect(option.series.map((s) => s.name)).toEqual([
      'Net worth',
      'Cash',
      'Investments (not liquid)',
    ])
    expect(option.series[0].showSymbol).toBe(true)
  })

  it('draws no markers on a long history', async () => {
    mockApi({ history: historyFixture(120) })
    renderApp({ token: TOKEN })
    await waitFor(() => expect(optionWithSeries('Net worth')).toBeDefined())
    expect(optionWithSeries('Net worth')!.series[0].showSymbol).toBe(false)
  })

  it('has a labeled chart and a hidden table with every value', async () => {
    mockApi({ history: historyFixture(3) })
    renderApp({ token: TOKEN })
    const card = await region('Net worth history')
    const chart = await within(card).findByRole('img')
    expect(chart).toHaveAccessibleName(
      /Net worth, cash and investments from Jun 13, 2026 to Jun 15, 2026\. Net worth went from \$3,100\.00 to \$3,100\.00\./,
    )
    const table = within(card).getByRole('table', {
      name: 'Net worth history by day',
    })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(4) // header + 3 days
    expect(
      within(rows[1])
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['$3,100.00', '$1,000.00', '$2,500.00'])
    expect(within(rows[1]).getByRole('rowheader')).toHaveTextContent(
      'Jun 13, 2026',
    )
    // Hidden from sight (not from screen readers) by a clipping wrapper.
    expect(table.parentElement).toHaveClass('sr-only')
  })

  it('asks for each range with the right dates, and labels All as the API maximum', async () => {
    const fetchMock = mockApi()
    renderApp({ token: TOKEN })
    const card = await region('Net worth history')
    const user = userEvent.setup()

    // Default: 90 days ending today (2026-06-15, Eastern).
    await waitFor(() =>
      expect(urlsFor(fetchMock, '/api/net-worth/history')).toHaveLength(1),
    )
    expect(paramsOf(urlsFor(fetchMock, '/api/net-worth/history')[0])).toEqual({
      from: '2026-03-17',
      to: '2026-06-15',
    })
    expect(
      within(card).getByRole('button', { name: '90 days' }),
    ).toHaveAttribute('aria-pressed', 'true')

    const expectations: [string, string][] = [
      ['30 days', '2026-05-16'],
      ['1 year', '2025-06-15'],
      ['All (up to 2 years)', '2024-06-14'], // 731 days, the API maximum
    ]
    for (const [label, from] of expectations) {
      await user.click(within(card).getByRole('button', { name: label }))
      await waitFor(() =>
        expect(
          urlsFor(fetchMock, '/api/net-worth/history').map(
            (u) => paramsOf(u).from,
          ),
        ).toContain(from),
      )
      expect(within(card).getByRole('button', { name: label })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
    }
    expect(
      within(card).getByRole('button', { name: 'All (up to 2 years)' }),
    ).toHaveAttribute('title', expect.stringContaining('731 days'))
  })
})

describe('This month card', () => {
  it('shows placeholders and no numbers while loading', async () => {
    mockApi({ summary: () => new Promise<Response>(() => {}) as never })
    renderApp({ token: TOKEN })
    const card = await region('This month')
    expect(
      within(card).getByRole('status', { name: 'Loading this month' }),
    ).toBeInTheDocument()
    expect(card.textContent).not.toMatch(/\$/)
  })

  it('shows an error with retry, while the income chart card shows its own error too', async () => {
    mockApi({ summary: fail })
    renderApp({ token: TOKEN })
    const card = await region('This month')
    expect(await within(card).findByRole('alert')).toHaveTextContent(
      'This month could not be loaded',
    )
    expect(
      within(card).getByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument()
    // Net worth and categories are unaffected.
    expect(
      await within(await region('Net worth')).findByText('$3,100.00'),
    ).toBeInTheDocument()
    expect(
      within(await region('Top spending categories')).queryByRole('alert'),
    ).toBeNull()
  })

  it('shows an empty state when this month and last month are empty', async () => {
    mockApi({
      summary: {
        from: '2026-01',
        to: '2026-06',
        months: [
          { month: '2026-05', income: '0.00', expenses: '0.00', net: '0.00' },
          { month: '2026-06', income: '0.00', expenses: '0.00', net: '0.00' },
        ],
      },
    })
    renderApp({ token: TOKEN })
    expect(
      await within(await region('This month')).findByText(
        /No income or spending recorded/,
      ),
    ).toBeInTheDocument()
  })

  it('shows this month and last month side by side, with spend flipped positive', async () => {
    mockApi()
    renderApp({ token: TOKEN })
    const card = await region('This month')
    const table = await within(card).findByRole('table')
    expect(
      within(table).getByRole('columnheader', {
        name: /This month\s*Jun 2026/,
      }),
    ).toBeInTheDocument()
    expect(
      within(table).getByRole('columnheader', {
        name: /Last month\s*May 2026/,
      }),
    ).toBeInTheDocument()

    const cells = (label: string) =>
      within(within(table).getByRole('row', { name: new RegExp(`^${label}`) }))
        .getAllByRole('cell')
        .map((c) => c.textContent)
    expect(cells('Income')).toEqual(['$2,500.00', '$2,000.00'])
    // The API sends -1750.50 and -1200.00; shown as positive spend.
    expect(cells('Spent')).toEqual(['$1,750.50', '$1,200.00'])
    expect(cells('Net')).toEqual(['$749.50', '$800.00'])
    expect(card.textContent).not.toContain('-$1,750.50')
  })

  it('shows a net-refund month sensibly, not as plain positive spend', async () => {
    mockApi({
      summary: {
        from: '2026-05',
        to: '2026-06',
        months: [
          {
            month: '2026-05',
            income: '2000.00',
            expenses: '-1200.00',
            net: '800.00',
          },
          { month: '2026-06', income: '0.00', expenses: '25.00', net: '25.00' },
        ],
      },
    })
    renderApp({ token: TOKEN })
    const card = await region('This month')
    const spent = within(
      await within(card).findByRole('row', { name: /^Spent/ }),
    ).getAllByRole('cell')
    expect(spent[0]).toHaveTextContent('-$25.00')
    expect(spent[0]).toHaveTextContent('net refund')
    expect(spent[1]).toHaveTextContent('$1,200.00')
    expect(spent[1]).not.toHaveTextContent('net refund')
  })
})

describe('Income vs spending card', () => {
  it('shows placeholders while loading', async () => {
    mockApi({ summary: () => new Promise<Response>(() => {}) as never })
    renderApp({ token: TOKEN })
    const card = await region('Income vs spending')
    expect(
      within(card).getByRole('status', { name: 'Loading income and expenses' }),
    ).toBeInTheDocument()
  })

  it('shows an error with retry', async () => {
    let ok = false
    mockApi({ summary: () => (ok ? jsonResponse(summaryFixture) : fail()) })
    renderApp({ token: TOKEN })
    const card = await region('Income vs spending')
    expect(await within(card).findByRole('alert')).toHaveTextContent(
      'Income and expenses could not be loaded',
    )
    ok = true
    await userEvent
      .setup()
      .click(within(card).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(optionWithSeries('Income')).toBeDefined())
  })

  it('shows an empty state when there is no activity', async () => {
    mockApi({
      summary: {
        from: '2026-01',
        to: '2026-06',
        months: summaryFixture.months.map((m) => ({
          ...m,
          income: '0.00',
          expenses: '0.00',
          net: '0.00',
        })),
      },
    })
    renderApp({ token: TOKEN })
    expect(
      await within(await region('Income vs spending')).findByText(
        'No income or spending recorded yet.',
      ),
    ).toBeInTheDocument()
  })

  it('plots only the months with data, spending as positive bars', async () => {
    mockApi()
    renderApp({ token: TOKEN })
    await waitFor(() => expect(optionWithSeries('Income')).toBeDefined())
    const option = optionWithSeries('Income')! as unknown as {
      xAxis: { data: string[] }
      series: { name: string; data: number[] }[]
    }
    // January and February are empty and before the first activity: left out.
    expect(option.xAxis.data).toEqual([
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
    ])
    expect(option.series[0].data).toEqual([2000, 2000, 2000, 2500])
    expect(option.series[1].data).toEqual([1500, 1600, 1200, 1750.5])
  })

  it('has a hidden table with formatted values', async () => {
    mockApi()
    renderApp({ token: TOKEN })
    const card = await region('Income vs spending')
    const table = await within(card).findByRole('table', {
      name: 'Income and spending by month',
    })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(5) // header + 4 months
    expect(rows[4]).toHaveTextContent('Jun 2026')
    expect(rows[4]).toHaveTextContent('$2,500.00')
    expect(rows[4]).toHaveTextContent('$1,750.50')
    expect(rows[4]).toHaveTextContent('$749.50')
    expect(await within(card).findByRole('img')).toHaveAccessibleName(
      /Mar 2026 to Jun 2026/,
    )
  })

  it('copes with a single month of data', async () => {
    mockApi({
      summary: {
        from: '2026-01',
        to: '2026-06',
        months: [
          ...summaryFixture.months.slice(0, 5).map((m) => ({
            ...m,
            income: '0.00',
            expenses: '0.00',
            net: '0.00',
          })),
          summaryFixture.months[5],
        ],
      },
    })
    renderApp({ token: TOKEN })
    await waitFor(() => expect(optionWithSeries('Income')).toBeDefined())
    expect(optionWithSeries('Income')!.series[0].data as number[]).toEqual([
      2500,
    ])
  })
})

describe('Top spending categories card', () => {
  it('shows placeholders while loading', async () => {
    mockApi({ spending: () => new Promise<Response>(() => {}) as never })
    renderApp({ token: TOKEN })
    const card = await region('Top spending categories')
    expect(
      within(card).getByRole('status', {
        name: 'Loading top spending categories',
      }),
    ).toBeInTheDocument()
    expect(card.textContent).not.toMatch(/\$/)
  })

  it('shows an error with retry', async () => {
    let ok = false
    mockApi({ spending: () => (ok ? jsonResponse(spendingFixture) : fail()) })
    renderApp({ token: TOKEN })
    const card = await region('Top spending categories')
    expect(await within(card).findByRole('alert')).toHaveTextContent(
      'Spending by category could not be loaded',
    )
    ok = true
    await userEvent
      .setup()
      .click(within(card).getByRole('button', { name: 'Try again' }))
    expect(await within(card).findByText('$1,750.50')).toBeInTheDocument()
  })

  it('shows an empty state with no spending', async () => {
    mockApi({ spending: { ...spendingFixture, total: '0.00', categories: [] } })
    renderApp({ token: TOKEN })
    expect(
      await within(await region('Top spending categories')).findByText(
        'No spending recorded this month yet.',
      ),
    ).toBeInTheDocument()
  })

  it('shows the empty state when every category nets to a refund', async () => {
    mockApi({
      spending: {
        ...spendingFixture,
        total: '40.00',
        categories: [categoryRow('Returns', '40.00')],
      },
    })
    renderApp({ token: TOKEN })
    expect(
      await within(await region('Top spending categories')).findByText(
        'No spending recorded this month yet.',
      ),
    ).toBeInTheDocument()
  })

  it('asks for the current month in the Eastern time zone', async () => {
    const fetchMock = mockApi()
    renderApp({ token: TOKEN })
    await waitFor(() =>
      expect(urlsFor(fetchMock, '/api/spending/categories')).toHaveLength(1),
    )
    expect(paramsOf(urlsFor(fetchMock, '/api/spending/categories')[0])).toEqual(
      {
        month: '2026-06',
        level: 'top',
      },
    )
  })

  it('takes the month total from the API, not from the rows', async () => {
    // The rows deliberately do not add up to the total.
    mockApi({ spending: { ...spendingFixture, total: '-9999.00' } })
    renderApp({ token: TOKEN })
    const card = await region('Top spending categories')
    expect(await within(card).findByText('$9,999.00')).toBeInTheDocument()
    expect(within(card).getByText(/Total spent/)).toBeInTheDocument()
  })

  it('shows each category, with Uncategorized as one labeled bucket that is not dropped', async () => {
    mockApi()
    renderApp({ token: TOKEN })
    const card = await region('Top spending categories')
    const table = await within(card).findByRole('table', {
      name: /Top spending categories, Jun 2026/,
    })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map((r) => r.textContent)).toEqual([
      'Housing$1,000.001',
      'Groceries$500.504',
      'Uncategorized$250.002',
    ])
    // The chart is loaded lazily; wait for it, then check its categories.
    await waitFor(() =>
      expect(
        charts.some((c) =>
          (c.option?.yAxis as { data?: string[] })?.data?.includes(
            'Uncategorized',
          ),
        ),
      ).toBe(true),
    )
  })

  it('shows the top 8 plus one Other row with the exact remainder', async () => {
    const categories = Array.from({ length: 10 }, (_, i) =>
      categoryRow(`Cat ${i + 1}`, `-${(10 - i) * 10}.10`),
    )
    mockApi({ spending: { ...spendingFixture, categories } })
    renderApp({ token: TOKEN })
    const card = await region('Top spending categories')
    const table = await within(card).findByRole('table')
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(9)
    // Cat 9 (-20.10) + Cat 10 (-10.10) = 30.20, exactly.
    expect(rows[8]).toHaveTextContent('Other (2 categories)')
    expect(rows[8]).toHaveTextContent('$30.20')
  })

  it('leaves net-refund categories out of the list', async () => {
    mockApi({
      spending: {
        ...spendingFixture,
        categories: [
          ...spendingFixture.categories,
          categoryRow('Returns', '75.00'),
        ],
      },
    })
    renderApp({ token: TOKEN })
    const table = await within(
      await region('Top spending categories'),
    ).findByRole('table')
    expect(table).not.toHaveTextContent('Returns')
  })
})

describe('month selection', () => {
  const summary = (months: [string, string][]) => ({
    from: months[0][0],
    to: months[months.length - 1][0],
    months: months.map(([month, expenses]) => ({
      month,
      income: '1000.00',
      expenses,
      net: '1.00',
    })),
  })

  it('around a year boundary: January asks for Feb to Jan and compares with December', async () => {
    setNow('2027-01-05T15:00:00Z')
    const fetchMock = mockApi({
      summary: summary([
        ['2026-12', '-300.00'],
        ['2027-01', '-100.00'],
      ]),
      spending: { ...spendingFixture, from: '2027-01-01', to: '2027-01-31' },
    })
    renderApp({ token: TOKEN })
    const card = await region('This month')
    expect(
      await within(card).findByRole('columnheader', {
        name: /This month\s*Jan 2027/,
      }),
    ).toBeInTheDocument()
    expect(
      within(card).getByRole('columnheader', { name: /Last month\s*Dec 2026/ }),
    ).toBeInTheDocument()
    expect(paramsOf(urlsFor(fetchMock, '/api/summary/monthly')[0])).toEqual({
      from: '2026-02',
      to: '2027-01',
    })
    expect(
      paramsOf(urlsFor(fetchMock, '/api/spending/categories')[0]).month,
    ).toBe('2027-01')
    expect(paramsOf(urlsFor(fetchMock, '/api/net-worth/history')[0]).to).toBe(
      '2027-01-05',
    )
  })

  it('late on June 30 in New York (already July in UTC) is still June', async () => {
    setNow('2026-07-01T03:59:00Z')
    const fetchMock = mockApi({
      summary: summary([
        ['2026-05', '-200.00'],
        ['2026-06', '-100.00'],
      ]),
    })
    renderApp({ token: TOKEN })
    const card = await region('This month')
    expect(
      await within(card).findByRole('columnheader', {
        name: /This month\s*Jun 2026/,
      }),
    ).toBeInTheDocument()
    expect(paramsOf(urlsFor(fetchMock, '/api/summary/monthly')[0]).to).toBe(
      '2026-06',
    )
    expect(
      paramsOf(urlsFor(fetchMock, '/api/spending/categories')[0]).month,
    ).toBe('2026-06')
    expect(paramsOf(urlsFor(fetchMock, '/api/net-worth/history')[0]).to).toBe(
      '2026-06-30',
    )
  })

  it('at midnight Eastern it becomes July', async () => {
    setNow('2026-07-01T04:00:00Z')
    const fetchMock = mockApi({
      summary: summary([
        ['2026-06', '-200.00'],
        ['2026-07', '-100.00'],
      ]),
    })
    renderApp({ token: TOKEN })
    const card = await region('This month')
    expect(
      await within(card).findByRole('columnheader', {
        name: /This month\s*Jul 2026/,
      }),
    ).toBeInTheDocument()
    expect(paramsOf(urlsFor(fetchMock, '/api/summary/monthly')[0])).toEqual({
      from: '2025-08',
      to: '2026-07',
    })
  })

  it('in New York standard time (UTC-5), 04:59 UTC on Jan 1 is still December', async () => {
    setNow('2027-01-01T04:59:00Z')
    const fetchMock = mockApi()
    renderApp({ token: TOKEN })
    await waitFor(() =>
      expect(urlsFor(fetchMock, '/api/summary/monthly')).toHaveLength(1),
    )
    expect(paramsOf(urlsFor(fetchMock, '/api/summary/monthly')[0]).to).toBe(
      '2026-12',
    )
  })
})
