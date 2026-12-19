/**
 * The net worth history card is parked: it is not on the Overview page, but
 * the component, hook and endpoint are kept and tested here. The harness
 * renders the old Overview layout (history card included) so the tests below
 * are the ones that used to run against the page, with their assertions
 * unchanged.
 */
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { optionWithSeries, charts } from '@/test/echartsMock.ts'
import { historyFixture, jsonResponse } from '@/test/fixtures.ts'
import { mockApi, paramsOf, renderWithProviders } from '@/test/render.tsx'
import { IncomeExpensesCard } from './IncomeExpensesCard.tsx'
import { NetWorthCard } from './NetWorthCard.tsx'
import { NetWorthHistoryCard } from './NetWorthHistoryCard.tsx'
import { ThisMonthCard } from './ThisMonthCard.tsx'
import { TopCategoriesCard } from './TopCategoriesCard.tsx'

const TOKEN = 'fake-token-for-tests-0123456789abcdef0123'

/** The Overview as it was before the history card was parked. */
function ParkedOverview() {
  return (
    <section className="space-y-6">
      <NetWorthCard />
      <NetWorthHistoryCard />
      <div className="grid gap-6 md:grid-cols-2">
        <ThisMonthCard />
        <IncomeExpensesCard />
        <TopCategoriesCard />
      </div>
    </section>
  )
}
const renderParked = () =>
  renderWithProviders(<ParkedOverview />, { token: TOKEN })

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

describe('Net worth history card (parked)', () => {
  it('shows placeholders and no numbers while loading', async () => {
    mockApi({ history: () => new Promise<Response>(() => {}) as never })
    renderParked()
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
    renderParked()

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
    renderParked()
    const card = await region('Net worth history')
    expect(await within(card).findByText(/No history yet/)).toBeInTheDocument()
    expect(optionWithSeries('Net worth')).toBeUndefined()
  })

  it('shows the "builds daily" note instead of an empty chart for one day', async () => {
    mockApi({ history: historyFixture(1) })
    renderParked()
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
    renderParked()
    await waitFor(() => expect(optionWithSeries('Net worth')).toBeDefined())
    const option = optionWithSeries('Net worth')!
    expect(option.series.map((s) => s.name)).toEqual([
      'Net worth',
      'Cash',
      'Investments (total)',
    ])
    expect(option.series[0].showSymbol).toBe(true)
  })

  it('draws no markers on a long history', async () => {
    mockApi({ history: historyFixture(120) })
    renderParked()
    await waitFor(() => expect(optionWithSeries('Net worth')).toBeDefined())
    expect(optionWithSeries('Net worth')!.series[0].showSymbol).toBe(false)
  })

  it('has a labeled chart and a hidden table with every value', async () => {
    mockApi({ history: historyFixture(3) })
    renderParked()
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
    renderParked()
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

// The `to` date of the history request follows the app time zone. These two
// checks used to sit in the Overview month tests; the clocks are the same.
describe('Net worth history card (parked): the end date follows the app time zone', () => {
  it('on January 5, 2027 it ends on 2027-01-05', async () => {
    setNow('2027-01-05T15:00:00Z')
    const fetchMock = mockApi()
    renderParked()
    await waitFor(() =>
      expect(urlsFor(fetchMock, '/api/net-worth/history')).toHaveLength(1),
    )
    expect(paramsOf(urlsFor(fetchMock, '/api/net-worth/history')[0]).to).toBe(
      '2027-01-05',
    )
  })

  it('late on June 30 in New York (already July in UTC) it still ends on 2026-06-30', async () => {
    setNow('2026-07-01T03:59:00Z')
    const fetchMock = mockApi()
    renderParked()
    await waitFor(() =>
      expect(urlsFor(fetchMock, '/api/net-worth/history')).toHaveLength(1),
    )
    expect(paramsOf(urlsFor(fetchMock, '/api/net-worth/history')[0]).to).toBe(
      '2026-06-30',
    )
  })
})
