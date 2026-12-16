import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SpendingByCategory } from '@/api/schemas.ts'
import { lastDayOfMonth } from '@/lib/time.ts'
import { jsonResponse } from '@/test/fixtures.ts'
import { mockFetch, paramsOf, renderApp } from '@/test/render.tsx'

const TOKEN = 'fake-token-for-tests-0123456789abcdef0123'

// Noon in New York on 2026-06-15, so the current month is 2026-06.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T16:00:00Z'))
})
afterEach(() => vi.useRealTimers())

type Row = SpendingByCategory['categories'][number]
const row = (
  id: string | null,
  name: string,
  amount: string,
  parent: [string, string] | null = null,
  transactions = 2,
): Row => ({
  category_id: id,
  name,
  parent_id: parent?.[0] ?? null,
  parent_name: parent?.[1] ?? null,
  transactions,
  amount,
})

// The listed rows add up to -2670.00, but the API total is -2640.00 because a
// refunded category (+30.00) is netted into it. The page must show the API's.
const TOP: Row[] = [
  row('cat-housing', 'Housing', '-1610.00', null, 4),
  row('cat-food', 'Food and Drink', '-820.00', null, 12),
  row('cat-shopping', 'Shopping', '-200.00', null, 3),
  row(null, 'Uncategorized', '-40.00'),
  row('cat-returns', 'Returns', '30.00'),
]
const DETAILED: Row[] = [
  row('cat-rent', 'Rent', '-1500.00', ['cat-housing', 'Housing'], 1),
  row(
    'cat-groceries',
    'Groceries',
    '-520.00',
    ['cat-food', 'Food and Drink'],
    8,
  ),
  row('cat-dining', 'Dining', '-300.00', ['cat-food', 'Food and Drink'], 4),
  row('cat-shopping', 'Shopping', '-200.00', null, 3),
  row('cat-housing', 'Housing', '-100.00', null, 2),
  row('cat-util', 'Utilities', '-10.00', ['cat-housing', 'Housing'], 1),
  row(null, 'Uncategorized', '-40.00'),
  row('cat-returns', 'Returns', '30.00'),
]

function body(
  month: string,
  level: 'top' | 'detailed',
  rows: Row[],
  total: string,
  range?: { from: string; to: string },
) {
  return {
    from: range?.from ?? `${month}-01`,
    to: range?.to ?? lastDayOfMonth(month),
    level,
    total,
    categories: rows,
  }
}

type Handler = (p: Record<string, string>) => Response | Promise<Response>
function fakeApi(onSpending?: Handler) {
  return mockFetch((url) => {
    if (url.split('?')[0] !== '/api/spending/categories') {
      return jsonResponse({}, 404)
    }
    const p = paramsOf(url)
    if (onSpending) return onSpending(p) as Response
    const level = p.level === 'detailed' ? 'detailed' : 'top'
    return jsonResponse(
      body(
        p.month,
        level,
        level === 'top' ? TOP : DETAILED,
        '-2640.00',
        p.from ? { from: p.from, to: p.to } : undefined,
      ),
    )
  })
}
const calls = (m: ReturnType<typeof fakeApi>) =>
  m.mock.calls
    .map(([u]) => String(u))
    .filter((u) => u.split('?')[0] === '/api/spending/categories')
    .map(paramsOf)

const open = (query = '') =>
  renderApp({ token: TOKEN, route: `/spending${query}` })
const list = () => screen.findByRole('list', { name: 'Categories' })

describe('Spending page: month', () => {
  it('starts on the current month in the app time zone, asking for both levels', async () => {
    const m = fakeApi()
    open()
    await list()
    expect(screen.getByLabelText('Month')).toHaveValue('2026-06')
    const levels = calls(m).map((p) => `${p.month}/${p.level}`)
    expect(levels).toContain('2026-06/top')
    expect(levels).toContain('2026-06/detailed')
  })

  it('goes back across the year boundary and forward again', async () => {
    const m = fakeApi()
    open('?month=2026-01')
    await list()
    await userEvent.click(
      screen.getByRole('button', { name: 'Previous month' }),
    )
    await waitFor(() =>
      expect(calls(m).some((p) => p.month === '2025-12')).toBe(true),
    )
    expect(screen.getByLabelText('Month')).toHaveValue('2025-12')
    await userEvent.click(screen.getByRole('button', { name: 'Next month' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Month')).toHaveValue('2026-01'),
    )
  })

  it('cannot go past the current month', async () => {
    const m = fakeApi()
    open()
    await list()
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled()
    const values = within(screen.getByLabelText('Month'))
      .getAllByRole('option')
      .map((o) => (o as HTMLOptionElement).value)
    // Whole year first, then January up to the current month only.
    expect(values).toEqual([
      '',
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
    ])
    expect(calls(m).every((p) => (p.month ?? '9999') <= '2026-06')).toBe(true)
  })

  it('clamps a future month in the URL and ignores a junk one', async () => {
    const m = fakeApi()
    open('?month=2027-03')
    await list()
    expect(calls(m).every((p) => p.month === '2026-06')).toBe(true)
    expect(screen.getByLabelText('Month')).toHaveValue('2026-06')
  })

  it('ignores an invalid month value', async () => {
    const m = fakeApi()
    open('?month=<b>x</b>')
    await list()
    expect(calls(m).every((p) => p.month === '2026-06')).toBe(true)
    expect(document.body.innerHTML).not.toContain('<b>x</b>')
  })

  it('the picker changes the month and returns to the top level', async () => {
    const m = fakeApi()
    open('?month=2026-06&category=cat-housing')
    await screen.findByRole('button', { name: 'All categories' })
    await userEvent.selectOptions(screen.getByLabelText('Month'), '2026-03')
    await waitFor(() =>
      expect(calls(m).some((p) => p.month === '2026-03')).toBe(true),
    )
    await list()
    expect(screen.queryByRole('button', { name: 'All categories' })).toBeNull()
  })

  it('stops Previous at the earliest month the picker offers', async () => {
    fakeApi()
    open('?month=2024-07')
    await list()
    expect(
      screen.getByRole('button', { name: 'Previous month' }),
    ).toBeDisabled()
  })
})

describe('Spending page: categories', () => {
  it('shows the API total (not a sum), ranked rows, and Uncategorized labeled', async () => {
    fakeApi()
    open()
    const ul = await list()
    expect(screen.getByText('$2,640.00')).toBeVisible()
    const names = within(ul)
      .getAllByRole('listitem')
      .map((li) => li.querySelector('p')?.textContent)
    expect(names).toEqual([
      'Housing',
      'Food and Drink',
      'Shopping',
      'Uncategorized',
    ])
  })

  it('leaves out a net-refund category and says so', async () => {
    fakeApi()
    open()
    const ul = await list()
    expect(within(ul).queryByText('Returns')).toBeNull()
    expect(
      screen.getByText(/1 category is not listed because refunds exceeded/),
    ).toBeVisible()
  })

  it('has a hidden data table with every row', async () => {
    fakeApi()
    open()
    await list()
    const table = screen.getByRole('table', {
      name: 'Spending by category, Jun 2026',
    })
    expect(within(table).getAllByRole('row')).toHaveLength(5)
    expect(
      within(table).getByRole('rowheader', { name: 'Uncategorized' }),
    ).toBeVisible()
    expect(within(table).getByText('$1,610.00')).toBeInTheDocument()
    expect(table.closest('.sr-only')).not.toBeNull()
  })

  it('links each category to the Transactions filter for that month', async () => {
    fakeApi()
    open('?month=2026-05')
    const ul = await list()
    expect(
      within(ul).getByRole('link', { name: 'View Housing transactions' }),
    ).toHaveAttribute(
      'href',
      '/transactions?range=custom&from=2026-05-01&to=2026-05-31&category=cat-housing&flow=expense',
    )
    expect(
      within(ul).getByRole('link', { name: 'View Uncategorized transactions' }),
    ).toHaveAttribute(
      'href',
      '/transactions?range=custom&from=2026-05-01&to=2026-05-31&category=uncategorized&flow=expense',
    )
  })

  it('a link opens the Transactions page with those filters applied', async () => {
    const seen: string[] = []
    mockFetch((url) => {
      const path = url.split('?')[0]
      const p = paramsOf(url)
      if (path === '/api/spending/categories') {
        const level = p.level === 'detailed' ? 'detailed' : 'top'
        return jsonResponse(
          body(p.month, level, level === 'top' ? TOP : DETAILED, '-2640.00'),
        )
      }
      if (path === '/api/transactions') {
        seen.push(url)
        return jsonResponse({ items: [], next_cursor: null })
      }
      return jsonResponse({ accounts: [], categories: [] })
    })
    open('?month=2026-05')
    const ul = await list()
    await userEvent.click(
      within(ul).getByRole('link', {
        name: 'View Food and Drink transactions',
      }),
    )
    await screen.findByRole('heading', { name: 'Transactions' })
    await waitFor(() => expect(seen.length).toBeGreaterThan(0))
    expect(paramsOf(seen[0])).toMatchObject({
      from: '2026-05-01',
      to: '2026-05-31',
      category_id: 'cat-food',
      flow_type: 'expense',
    })
  })
})

describe('Spending page: drill-down', () => {
  it('offers Subcategories only where subcategories exist', async () => {
    fakeApi()
    open()
    const ul = await list()
    await waitFor(() =>
      expect(
        within(ul).getByRole('button', { name: 'Subcategories of Housing' }),
      ).toBeVisible(),
    )
    expect(
      within(ul).getByRole('button', {
        name: 'Subcategories of Food and Drink',
      }),
    ).toBeVisible()
    // Shopping and Uncategorized have none.
    expect(
      within(ul).queryByRole('button', { name: 'Subcategories of Shopping' }),
    ).toBeNull()
    expect(
      within(ul).queryByRole('button', {
        name: /Subcategories of Uncategorized/,
      }),
    ).toBeNull()
  })

  it('shows a parent’s subcategories, then goes back', async () => {
    fakeApi()
    open()
    const ul = await list()
    await userEvent.click(
      await within(ul).findByRole('button', {
        name: 'Subcategories of Food and Drink',
      }),
    )
    const sub = await screen.findByRole('list', { name: 'Categories' })
    expect(
      within(sub)
        .getAllByRole('listitem')
        .map((li) => li.querySelector('p')?.textContent),
    ).toEqual(['Groceries', 'Dining'])
    // The parent's total is the API's own row for it.
    expect(screen.getByText('$820.00')).toBeVisible()
    expect(
      screen.getByRole('table', {
        name: 'Food and Drink spending by subcategory, Jun 2026',
      }),
    ).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: 'All categories' }),
    )
    const top = await list()
    expect(within(top).getByText('Housing')).toBeVisible()
  })

  it('shows spending recorded directly on the parent, without a link', async () => {
    fakeApi()
    open('?category=cat-housing')
    const sub = await list()
    const items = within(sub).getAllByRole('listitem')
    expect(items.map((li) => li.querySelector('p')?.textContent)).toEqual([
      'Rent',
      'Housing (no subcategory)',
      'Utilities',
    ])
    const direct = items[1]
    expect(within(direct).queryByRole('link')).toBeNull()
    expect(
      within(items[0]).getByRole('link', { name: 'View Rent transactions' }),
    ).toHaveAttribute('href', expect.stringContaining('category=cat-rent'))
    // A link for the whole parent is offered above the list.
    expect(
      screen.getByRole('link', { name: 'View all Housing transactions' }),
    ).toHaveAttribute('href', expect.stringContaining('category=cat-housing'))
  })

  it('falls back to the top level for an unknown category in the URL', async () => {
    fakeApi()
    open('?category=nope')
    const ul = await list()
    expect(within(ul).getByText('Housing')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'All categories' })).toBeNull()
  })

  it('keeps the page working when subcategories fail to load', async () => {
    fakeApi((p) =>
      p.level === 'detailed'
        ? jsonResponse({}, 500)
        : jsonResponse(body(p.month, 'top', TOP, '-2640.00')),
    )
    open()
    const ul = await list()
    expect(
      await screen.findByText(/Subcategories could not be loaded/),
    ).toBeVisible()
    expect(
      within(ul).queryByRole('button', { name: /Subcategories of/ }),
    ).toBeNull()
    expect(
      within(ul).getByRole('link', { name: 'View Housing transactions' }),
    ).toBeVisible()
  })
})

describe('Spending page: states', () => {
  it('shows a placeholder with no digits while loading', async () => {
    fakeApi(() => new Promise<Response>(() => {}) as unknown as Response)
    open()
    const loading = await screen.findByRole('status', {
      name: 'Loading spending by category',
    })
    expect(loading.textContent).toBe('')
    expect(screen.queryByRole('list', { name: 'Categories' })).toBeNull()
  })

  it('shows an error with Try again, which loads the data', async () => {
    let fail = true
    fakeApi((p) =>
      fail
        ? jsonResponse({}, 500)
        : jsonResponse(
            body(
              p.month,
              p.level === 'detailed' ? 'detailed' : 'top',
              p.level === 'detailed' ? DETAILED : TOP,
              '-2640.00',
            ),
          ),
    )
    open()
    expect(
      await screen.findByText('Spending by category could not be loaded.'),
    ).toBeVisible()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await list()).toBeVisible()
  })

  it('says so when a month has no spending', async () => {
    fakeApi((p) =>
      jsonResponse(
        body(p.month, p.level === 'detailed' ? 'detailed' : 'top', [], '0.00'),
      ),
    )
    open()
    expect(
      await screen.findByText('No spending recorded for this month.'),
    ).toBeVisible()
    expect(screen.queryByRole('list', { name: 'Categories' })).toBeNull()
  })

  it('treats a month where every category netted to refunds as empty', async () => {
    fakeApi((p) =>
      jsonResponse(
        body(
          p.month,
          p.level === 'detailed' ? 'detailed' : 'top',
          [row('cat-returns', 'Returns', '30.00')],
          '30.00',
        ),
      ),
    )
    open()
    expect(
      await screen.findByText('No spending recorded for this month.'),
    ).toBeVisible()
  })

  it('keeps the old month on screen, dimmed, while the next loads', async () => {
    const waiting: ((r: Response) => void)[] = []
    const levelOf = (p: Record<string, string>) =>
      p.level === 'detailed' ? 'detailed' : 'top'
    fakeApi((p) =>
      p.month === '2026-05'
        ? (new Promise<Response>((resolve) =>
            waiting.push(resolve),
          ) as unknown as Response)
        : jsonResponse(
            body(
              p.month,
              levelOf(p),
              levelOf(p) === 'detailed' ? DETAILED : TOP,
              '-2640.00',
            ),
          ),
    )
    open()
    await list()
    await userEvent.click(
      screen.getByRole('button', { name: 'Previous month' }),
    )
    await waitFor(() =>
      expect(
        screen.getByRole('region', { name: 'Spending by category' })
          .parentElement,
      ).toHaveAttribute('aria-busy', 'true'),
    )
    // Still the loaded month's rows, and its links still use its own dates.
    expect(
      screen.getByRole('link', { name: 'View Housing transactions' }),
    ).toHaveAttribute('href', expect.stringContaining('from=2026-06-01'))
    const only = [row('cat-x', 'Only May', '-5.00')]
    for (const resolve of waiting) {
      resolve(jsonResponse(body('2026-05', 'top', only, '-5.00')))
    }
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Categories' })).getByText(
          'Only May',
        ),
      ).toBeVisible(),
    )
    expect(
      screen.getByRole('region', { name: 'Spending by category' })
        .parentElement,
    ).toHaveAttribute('aria-busy', 'false')
  })

  it('notes that pending items and transfers are not counted', async () => {
    fakeApi()
    open()
    await list()
    expect(
      screen.getByText(/pending items and transfers are left out/),
    ).toBeVisible()
  })
})

describe('Spending page: year view', () => {
  const rangesOf = (m: ReturnType<typeof fakeApi>) =>
    calls(m).map((p) => `${p.from}..${p.to}/${p.level}`)

  it('asks for the whole year by its first and last day, at both levels', async () => {
    const m = fakeApi()
    open('?year=2025')
    await list()
    expect(rangesOf(m)).toContain('2025-01-01..2025-12-31/top')
    expect(rangesOf(m)).toContain('2025-01-01..2025-12-31/detailed')
    // No month parameter alongside a range (the API rejects that).
    expect(calls(m).every((p) => p.month === undefined)).toBe(true)
    expect(screen.getByLabelText('Year')).toHaveValue('2025')
    expect(screen.getByLabelText('Month')).toHaveValue('')
    expect(
      screen.getByRole('table', { name: 'Spending by category, 2025' }),
    ).toBeInTheDocument()
    expect(
      within(
        screen.getByRole('region', { name: 'Spending by category' }),
      ).getByText('2025'),
    ).toBeVisible()
  })

  it('"Whole year" in the month list switches to that year', async () => {
    const m = fakeApi()
    open('?month=2026-03')
    await list()
    await userEvent.selectOptions(screen.getByLabelText('Month'), '')
    await waitFor(() =>
      expect(rangesOf(m)).toContain('2026-01-01..2026-12-31/top'),
    )
    expect(screen.getByLabelText('Month')).toHaveValue('')
  })

  it('choosing a month from the year view goes back to that month', async () => {
    const m = fakeApi()
    open('?year=2025')
    await list()
    await userEvent.selectOptions(screen.getByLabelText('Month'), '2025-09')
    await waitFor(() =>
      expect(calls(m).some((p) => p.month === '2025-09')).toBe(true),
    )
    expect(screen.getByLabelText('Month')).toHaveValue('2025-09')
  })

  it('changing the year keeps the same month, inside the months offered', async () => {
    const m = fakeApi()
    open('?month=2026-03')
    await list()
    await userEvent.selectOptions(screen.getByLabelText('Year'), '2025')
    await waitFor(() =>
      expect(calls(m).some((p) => p.month === '2025-03')).toBe(true),
    )
    // 2024 only starts in July, so March moves to the first month offered.
    await userEvent.selectOptions(screen.getByLabelText('Year'), '2024')
    await waitFor(() =>
      expect(calls(m).some((p) => p.month === '2024-07')).toBe(true),
    )
    expect(screen.getByLabelText('Month')).toHaveValue('2024-07')
  })

  it('changing the year in the year view stays on a whole year', async () => {
    const m = fakeApi()
    open('?year=2026')
    await list()
    await userEvent.selectOptions(screen.getByLabelText('Year'), '2024')
    await waitFor(() =>
      expect(rangesOf(m)).toContain('2024-01-01..2024-12-31/top'),
    )
  })

  it('lists only the years offered, and only the months of the chosen year', async () => {
    fakeApi()
    open('?year=2024')
    await list()
    const years = within(screen.getByLabelText('Year'))
      .getAllByRole('option')
      .map((o) => (o as HTMLOptionElement).value)
    expect(years).toEqual(['2026', '2025', '2024'])
    const months = within(screen.getByLabelText('Month'))
      .getAllByRole('option')
      .map((o) => (o as HTMLOptionElement).value)
    expect(months).toEqual([
      '',
      '2024-07',
      '2024-08',
      '2024-09',
      '2024-10',
      '2024-11',
      '2024-12',
    ])
  })

  it('the arrows step by year, and stop at the first and current year', async () => {
    const m = fakeApi()
    open('?year=2025')
    await list()
    expect(screen.getByRole('button', { name: 'Next year' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Previous year' }))
    await waitFor(() =>
      expect(rangesOf(m)).toContain('2024-01-01..2024-12-31/top'),
    )
    expect(screen.getByRole('button', { name: 'Previous year' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Next year' }))
    await userEvent.click(screen.getByRole('button', { name: 'Next year' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Year')).toHaveValue('2026'),
    )
    expect(screen.getByRole('button', { name: 'Next year' })).toBeDisabled()
  })

  it('clamps a future year and ignores an invalid one', async () => {
    const m = fakeApi()
    open('?year=2031')
    await list()
    expect(rangesOf(m)).toContain('2026-01-01..2026-12-31/top')
    expect(rangesOf(m).some((r) => r.startsWith('2031'))).toBe(false)
  })

  it('ignores an invalid year and shows the current month', async () => {
    const m = fakeApi()
    open('?year=<b>x</b>')
    await list()
    expect(calls(m).every((p) => p.month === '2026-06')).toBe(true)
    expect(document.body.innerHTML).not.toContain('<b>x</b>')
  })

  it('links cover the whole year', async () => {
    fakeApi()
    open('?year=2025')
    const ul = await list()
    expect(
      within(ul).getByRole('link', { name: 'View Housing transactions' }),
    ).toHaveAttribute(
      'href',
      '/transactions?range=custom&from=2025-01-01&to=2025-12-31&category=cat-housing&flow=expense',
    )
    expect(
      within(ul).getByRole('link', { name: 'View Uncategorized transactions' }),
    ).toHaveAttribute(
      'href',
      expect.stringContaining('from=2025-01-01&to=2025-12-31'),
    )
  })

  it('drills down inside a year, and back out to the year', async () => {
    const m = fakeApi()
    open('?year=2025')
    const ul = await list()
    await userEvent.click(
      await within(ul).findByRole('button', {
        name: 'Subcategories of Housing',
      }),
    )
    const sub = await screen.findByRole('list', { name: 'Categories' })
    expect(within(sub).getByText('Rent')).toBeVisible()
    expect(
      within(sub).getByRole('link', { name: 'View Rent transactions' }),
    ).toHaveAttribute(
      'href',
      expect.stringContaining('from=2025-01-01&to=2025-12-31'),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'All categories' }),
    )
    expect(
      await within(await list()).findByText('Food and Drink'),
    ).toBeVisible()
    expect(screen.getByLabelText('Year')).toHaveValue('2025')
    expect(
      rangesOf(m).every((r) => r.startsWith('2025-01-01..2025-12-31')),
    ).toBe(true)
  })

  it('says "this year" when a year has no spending', async () => {
    fakeApi((p) =>
      jsonResponse(
        body('', p.level === 'detailed' ? 'detailed' : 'top', [], '0.00', {
          from: p.from,
          to: p.to,
        }),
      ),
    )
    open('?year=2025')
    expect(
      await screen.findByText('No spending recorded for this year.'),
    ).toBeVisible()
  })
})
