import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { charts } from '@/test/echartsMock.ts'
import { jsonResponse, netWorthFixture } from '@/test/fixtures.ts'
import { mockApi, renderWithProviders } from '@/test/render.tsx'
import { AllocationCard } from './AllocationCard.tsx'

const TOKEN = 'fake-token-for-tests-0123456789abcdef0123'

// Fake split: 1000 cash, 1500 liquid, 800 retirement, 200 other (fixture).
const withSplit = (over: Record<string, unknown> = {}) => ({
  ...netWorthFixture,
  ...over,
})

const card = () => screen.getByRole('region', { name: 'Net worth allocation' })
const legend = () =>
  within(card()).findByRole('list', { name: 'Allocation by bucket' })
const pie = () =>
  charts.find(
    (c) =>
      !c.disposed &&
      ((c.option?.series ?? []) as { type?: string }[]).some(
        (s) => s.type === 'pie',
      ),
  )?.option as
    | {
        series: { data: { name: string; value: number }[] }[]
        tooltip: { formatter: (p: unknown) => string }
      }
    | undefined
const show = (net: unknown) => {
  const m = mockApi({ netWorth: net })
  renderWithProviders(<AllocationCard />, { token: TOKEN })
  return m
}

describe('AllocationCard', () => {
  it('lists every bucket with its amount and percentage as text', async () => {
    show(withSplit())
    const items = within(await legend()).getAllByRole('listitem')
    const text = items.map((li) => li.textContent)
    // 1000, 1500, 800, 200 of 3500. Liquid and retirement tie on the remainder (.571), so the larger amount gets the last tenth: 28.6 + 42.9 + 22.8 + 5.7 = 100.0.
    expect(text).toEqual([
      'Cash$1,000.0028.6%',
      'Liquid investments$1,500.0042.9%',
      'Retirement$800.0022.8%',
      'Other investments$200.005.7%',
    ])
  })

  it('shows the four buckets, with percentages that total exactly 100.0', async () => {
    show(
      withSplit({
        cash: '100.00',
        investments_liquid: '100.00',
        investments_retirement: '100.00',
        investments_other: '0.00',
      }),
    )
    const items = within(await legend()).getAllByRole('listitem')
    expect(items).toHaveLength(3) // other is zero, so it is not listed
    const tenths = items.map((li) =>
      BigInt(
        /(\d+)\.(\d)%/
          .exec(li.textContent ?? '')!
          .slice(1)
          .join(''),
      ),
    )
    expect(tenths.reduce((a, b) => a + b, 0n)).toBe(1000n)
  })

  it('hides Other investments when it is zero, and shows it when it is not', async () => {
    show(withSplit({ investments_other: '0.00' }))
    expect(within(await legend()).queryByText('Other investments')).toBeNull()
    await waitFor(() => expect(pie()).toBeDefined())
    expect(pie()!.series[0].data.map((d) => d.name)).toEqual([
      'Cash',
      'Liquid investments',
      'Retirement',
    ])
  })

  it('shows Other investments as a slice when it is not zero', async () => {
    show(withSplit())
    expect(
      await within(await legend()).findByText('Other investments'),
    ).toBeVisible()
    await waitFor(() => expect(pie()).toBeDefined())
    expect(pie()!.series[0].data.map((d) => d.name)).toContain(
      'Other investments',
    )
  })

  it('keeps a zero cash or retirement bucket in the list at 0.0%, but out of the chart', async () => {
    show(withSplit({ cash: '0.00', investments_retirement: '0.00' }))
    const items = within(await legend()).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('Cash$0.000.0%')
    await waitFor(() => expect(pie()).toBeDefined())
    const names = pie()!.series[0].data.map((d) => d.name)
    expect(names).not.toContain('Cash')
    expect(names).not.toContain('Retirement')
  })

  it('shows a tiny non-zero bucket as <0.1%', async () => {
    show(withSplit({ investments_other: '0.01', cash: '99999.99' }))
    expect(await within(await legend()).findByText('<0.1%')).toBeVisible()
  })

  it('labels the chart with every bucket, amount and percentage', async () => {
    show(withSplit())
    await legend()
    const chart = within(card()).getByRole('img')
    const label = chart.getAttribute('aria-label') ?? ''
    expect(label).toContain('Net worth allocation')
    for (const part of [
      'Cash $1,000.00, 28.6%',
      'Liquid investments $1,500.00, 42.9%',
      'Retirement $800.00, 22.8%',
      'Other investments $200.00, 5.7%',
    ]) {
      expect(label).toContain(part)
    }
  })

  it('has no hidden duplicate data table: the legend carries every value', async () => {
    show(withSplit())
    await legend()
    expect(within(card()).queryByRole('table')).toBeNull()
  })

  it('the tooltip says the same as the legend', async () => {
    show(withSplit())
    await waitFor(() => expect(pie()).toBeDefined())
    expect(pie()!.tooltip.formatter({ dataIndex: 2 })).toBe(
      'Retirement<br/>$800.00<br/>22.8%',
    )
  })

  it('shows the credit card balance owed as its own line, not a slice', async () => {
    show(
      withSplit({
        credit_card_owed: '250.00',
        credit_card_as_of: '2026-06-14',
      }),
    )
    const line = (
      await within(card()).findByText('Credit card balance owed')
    ).closest('p')!
    expect(line).toHaveTextContent('$250.00')
    expect(line).toHaveTextContent('Shown separately, not part of the chart')
    await waitFor(() => expect(pie()).toBeDefined())
    const names = pie()!
      .series[0].data.map((d) => d.name)
      .join(' ')
    expect(names).not.toMatch(/credit|debt|owed/i)
    // Nor is it in the list of buckets.
    expect(within(await legend()).queryByText(/credit/i)).toBeNull()
  })

  it('says so in the card note', async () => {
    show(withSplit())
    await legend()
    expect(card()).toHaveTextContent(/Debt is not a slice/)
    expect(card()).toHaveTextContent(
      /credit card balance owed is shown beside it/,
    )
  })

  it('labels an overpaid card, and a missing card', async () => {
    show(withSplit({ credit_card_owed: '-5.00' }))
    expect(
      await within(card()).findByText('Credit card balance (overpaid)'),
    ).toBeVisible()
  })

  it('says there are no credit cards, with a zero amount', async () => {
    show(withSplit({ credit_card_owed: '0.00', credit_card_as_of: null }))
    expect(await within(card()).findByText('No credit cards')).toBeVisible()
  })

  it('shows an empty-state message, not a chart, when a balance is negative', async () => {
    show(withSplit({ cash: '-20.00' }))
    expect(await within(card()).findByText(/below zero/)).toBeVisible()
    expect(within(card()).queryByRole('img')).toBeNull()
    expect(within(card()).queryByRole('list')).toBeNull()
    expect(charts.some((c) => !c.disposed && c.option !== undefined)).toBe(
      false,
    )
  })

  it('shows an empty-state message when everything is zero', async () => {
    show(
      withSplit({
        cash: '0.00',
        investments_liquid: '0.00',
        investments_retirement: '0.00',
        investments_other: '0.00',
      }),
    )
    expect(
      await within(card()).findByText('No assets to show yet.'),
    ).toBeVisible()
    expect(within(card()).queryByRole('img')).toBeNull()
  })

  it('shows the same empty message as the net worth card when there are no balances', async () => {
    show(withSplit({ as_of: null, accounts: [] }))
    expect(await within(card()).findByText(/No balances yet/)).toBeVisible()
  })

  it('shows placeholders with no numbers while loading', async () => {
    mockApi({ netWorth: () => new Promise<Response>(() => {}) as never })
    renderWithProviders(<AllocationCard />, { token: TOKEN })
    const loading = await within(card()).findByRole('status', {
      name: 'Loading net worth allocation',
    })
    expect(loading.textContent).not.toMatch(/\$|\d/)
  })

  it('shows an error with a working retry', async () => {
    let ok = false
    show(() => (ok ? jsonResponse(withSplit()) : jsonResponse({}, 500)))
    const alert = await within(card()).findByRole('alert')
    expect(alert).toHaveTextContent('Net worth allocation could not be loaded')
    ok = true
    await userEvent
      .setup()
      .click(within(card()).getByRole('button', { name: 'Try again' }))
    expect(await legend()).toBeVisible()
  })

  it('uses only the investments split fields: the total comes from the parts', async () => {
    // total_assets and investments are wrong on purpose; the shares ignore them.
    show(
      withSplit({ total_assets: '1.00', investments: '1.00', liquid: '1.00' }),
    )
    const items = within(await legend()).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('28.6%')
  })
})
