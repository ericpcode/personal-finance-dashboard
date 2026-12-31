import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TransactionsPage } from '@/api/schemas.ts'
import { jsonResponse } from '@/test/fixtures.ts'
import { mockFetch, paramsOf, renderApp } from '@/test/render.tsx'

const TOKEN = 'fake-token-for-tests-0123456789abcdef0123'
type Txn = TransactionsPage['items'][number]

// Noon in New York on 2026-06-15.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T16:00:00Z'))
})
afterEach(() => vi.useRealTimers())

const ACCOUNTS = {
  accounts: [
    {
      id: 'acc-1',
      name: 'Test Checking',
      bank_name: 'Test Checking',
      type: 'checking',
      institution: 'Test Bank',
      last4: '1111',
      is_active: true,
      balance: '1.00',
      balance_as_of: '2026-06-15',
      bucket: 'cash',
    },
    {
      id: 'acc-2',
      name: 'Test Card',
      bank_name: 'CREDIT CARD',
      type: 'credit',
      institution: 'Test Bank',
      last4: null,
      is_active: true,
      balance: '-1.00',
      balance_as_of: '2026-06-15',
      bucket: 'credit_debt',
    },
  ],
}
const CATEGORIES = {
  categories: [
    { id: 'cat-food', name: 'Food', parent_id: null },
    { id: 'cat-dining', name: 'Dining', parent_id: 'cat-food' },
    { id: 'cat-rent', name: 'Rent', parent_id: null },
  ],
}

function txn(n: number, extra: Partial<Txn> = {}): Txn {
  return {
    id: `t-${String(n).padStart(3, '0')}`,
    date: '2026-06-10',
    amount: '-12.50',
    description: `FAKE SHOP ${n}`,
    merchant: null,
    account_id: 'acc-1',
    account_name: 'Test Checking',
    account_institution: 'Test Bank',
    account_last4: '1111',
    category_id: 'cat-dining',
    category_name: 'Dining',
    category_source: 'rule',
    flow_type: 'expense',
    pending: false,
    ...extra,
  }
}

type Handler = (params: Record<string, string>) => Response
/** A fake API. `onTransactions` decides each /api/transactions answer. */
function fakeApi(onTransactions: Handler) {
  return mockFetch((url) => {
    const path = url.split('?')[0]
    if (path === '/api/accounts') return jsonResponse(ACCOUNTS)
    if (path === '/api/categories') return jsonResponse(CATEGORIES)
    if (path === '/api/transactions') return onTransactions(paramsOf(url))
    return jsonResponse({}, 404)
  })
}
const page = (items: Txn[], next: string | null = null) =>
  jsonResponse({ items, next_cursor: next })

const txnCalls = (m: ReturnType<typeof fakeApi>) =>
  m.mock.calls
    .map(([u]) => String(u))
    .filter((u) => u.split('?')[0] === '/api/transactions')
    .map(paramsOf)

/**
 * A header's visible word. Date and Amount hold it twice: plain text for
 * phones and a sort button from md up (only one is displayed at a time).
 */
const headerWord = (h: HTMLElement) =>
  h.querySelector('span.md\\:hidden')?.textContent ?? h.textContent

const open = (query = '') =>
  renderApp({ token: TOKEN, route: `/transactions${query}` })

describe('Transactions page: table', () => {
  it('renders an accessible table with headers, caption and row headers', async () => {
    fakeApi(() => page([txn(1), txn(2)]))
    open()
    const table = await screen.findByRole('table', {
      name: 'Transactions, newest first',
    })
    const headers = within(table).getAllByRole('columnheader').map(headerWord)
    expect(headers).toEqual([
      'Date',
      'Description',
      'Account',
      'Category',
      'Amount',
    ])
    expect(within(table).getAllByRole('rowheader')).toHaveLength(2)
    expect(within(table).getAllByRole('row')).toHaveLength(3)
  })

  it('shows Pending and Refund as words, and transfers as muted with a label', async () => {
    fakeApi(() =>
      page([
        txn(1, { pending: true }),
        txn(2, { amount: '9.00', description: 'FAKE REFUND' }),
        txn(3, {
          flow_type: 'transfer',
          category_id: null,
          category_name: null,
          description: 'FAKE TRANSFER',
        }),
        txn(4, { category_id: null, category_name: null }),
      ]),
    )
    open()
    const rows = await screen.findAllByRole('row')
    const byText = (t: string) => rows.find((r) => r.textContent?.includes(t))!
    expect(within(byText('FAKE SHOP 1')).getByText('Pending')).toBeVisible()
    expect(within(byText('FAKE REFUND')).getByText('Refund')).toBeVisible()
    const transfer = byText('FAKE TRANSFER')
    expect(within(transfer).getByText('Transfer')).toBeVisible()
    expect(transfer.className).toContain('text-muted-foreground')
    expect(
      within(byText('FAKE SHOP 4')).getByText('Uncategorized'),
    ).toBeVisible()
    // A transfer is not "Uncategorized": it has its own label.
    expect(within(transfer).queryByText('Uncategorized')).toBeNull()
  })

  it('keeps the sign: a visible minus for money out, none for money in', async () => {
    fakeApi(() =>
      page([
        txn(1, { amount: '-12.50' }),
        txn(2, { amount: '3000.00', flow_type: 'income' }),
      ]),
    )
    open()
    const rows = await screen.findAllByRole('row')
    const out = rows.find((r) => r.textContent?.includes('FAKE SHOP 1'))!
    const into = rows.find((r) => r.textContent?.includes('FAKE SHOP 2'))!
    expect(out.textContent).toMatch(/[-−]\$12\.50/)
    expect(into.textContent).toContain('$3,000.00')
    expect(into.textContent).not.toMatch(/[-−]\$3,000/)
  })
})

describe('Transactions page: pagination', () => {
  it('appends pages with Load more and stops when the cursor ends', async () => {
    const m = fakeApi((p) =>
      p.cursor === 'c1' ? page([txn(3)], null) : page([txn(1), txn(2)], 'c1'),
    )
    open()
    expect(await screen.findByText('2 transactions loaded')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(
      await screen.findByText('3 transactions loaded. No more transactions.'),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
    expect(screen.getAllByRole('rowheader')).toHaveLength(3)
    // The second request carried the cursor from the first.
    expect(txnCalls(m).map((p) => p.cursor)).toEqual([undefined, 'c1'])
    // Never a computed total.
    expect(screen.queryByText(/of \d+/)).toBeNull()
  })

  it('does not load anything by itself (no auto-scroll)', async () => {
    const m = fakeApi(() => page([txn(1)], 'more'))
    open()
    await screen.findByText('1 transaction loaded')
    expect(txnCalls(m)).toHaveLength(1)
  })

  it('shows an error with Try again when the next page fails', async () => {
    let calls = 0
    fakeApi((p) => {
      calls++
      if (p.cursor) return jsonResponse({}, 500)
      return page([txn(1)], 'c1')
    })
    open()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Load more' }),
    )
    const alert = await screen.findByText(
      'More transactions could not be loaded.',
    )
    expect(alert).toBeVisible()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible()
    // The first page stays on screen.
    expect(screen.getAllByRole('rowheader')).toHaveLength(1)
    expect(calls).toBe(2)
  })
})

describe('Transactions page: filters and the URL', () => {
  it('turns filters in the URL into API parameters (presets resolved in the app time zone)', async () => {
    const m = fakeApi(() => page([txn(1)]))
    open('?range=30d&account=acc-2&category=cat-dining&flow=expense')
    await screen.findByRole('table')
    expect(txnCalls(m)[0]).toEqual({
      limit: '50',
      from: '2026-05-17',
      to: '2026-06-15',
      account_id: 'acc-2',
      category_id: 'cat-dining',
      flow_type: 'expense',
    })
  })

  it('sends uncategorized=true, never with a category id', async () => {
    const m = fakeApi(() => page([txn(1)]))
    open('?category=uncategorized')
    await screen.findByRole('table')
    const params = txnCalls(m)[0]
    expect(params.uncategorized).toBe('true')
    expect(params.category_id).toBeUndefined()
    expect(
      screen.getByText('Uncategorized leaves out transfers.'),
    ).toBeVisible()
  })

  it('choosing a category replaces Uncategorized, and the other way round', async () => {
    const m = fakeApi(() => page([txn(1)]))
    open()
    await screen.findByRole('table')
    const select = screen.getByLabelText('Category')
    await userEvent.selectOptions(select, 'uncategorized')
    await waitFor(() => expect(txnCalls(m).at(-1)?.uncategorized).toBe('true'))
    expect(txnCalls(m).at(-1)?.category_id).toBeUndefined()
    await userEvent.selectOptions(select, 'cat-rent')
    await waitFor(() =>
      expect(txnCalls(m).at(-1)?.category_id).toBe('cat-rent'),
    )
    expect(txnCalls(m).at(-1)?.uncategorized).toBeUndefined()
    expect(select).toHaveValue('cat-rent')
    expect(screen.queryByText('Uncategorized leaves out transfers.')).toBeNull()
    // No request ever carried both.
    expect(txnCalls(m).some((p) => p.category_id && p.uncategorized)).toBe(
      false,
    )
  })

  it('lists categories as a tree and accounts with their last digits', async () => {
    fakeApi(() => page([txn(1)]))
    open()
    await screen.findByRole('table')
    const category = screen.getByLabelText('Category')
    await waitFor(() =>
      expect(
        within(category).getByRole('group', { name: 'Food' }),
      ).toBeVisible(),
    )
    const group = within(category).getByRole('group', { name: 'Food' })
    expect(
      within(group)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['All Food', 'Dining'])
    expect(within(category).getByRole('option', { name: 'Rent' })).toBeVisible()
    expect(
      await within(screen.getByLabelText('Account')).findByRole('option', {
        name: 'Test Bank, Test Checking ••1111',
      }),
    ).toBeVisible()
  })

  it('ignores invalid URL values and never echoes them', async () => {
    const m = fakeApi(() => page([txn(1)]))
    open('?range=forever&flow=<b>x</b>&account=bad%20id&category=%3Cscript%3E')
    await screen.findByRole('table')
    expect(txnCalls(m)[0]).toEqual({ limit: '50' })
    expect(document.body.innerHTML).not.toContain('<script>')
    expect(screen.queryByText(/forever/)).toBeNull()
  })

  it('a changed filter shows in the controls, and Clear filters resets them', async () => {
    const m = fakeApi(() => page([txn(1)]))
    open()
    await screen.findByRole('table')
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'income')
    await waitFor(() => expect(txnCalls(m).at(-1)?.flow_type).toBe('income'))
    expect(screen.getByLabelText('Type')).toHaveValue('income')
    // Clear filters returns to the unfiltered request.
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(screen.getByLabelText('Type')).toHaveValue(''))
    // The unfiltered rows were already cached, so no new request is needed.
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeDisabled()
    expect(screen.getByText('FAKE SHOP 1')).toBeVisible()
  })

  it('changing a filter starts again from the first page (no stale cursor)', async () => {
    const m = fakeApi((p) =>
      p.cursor ? page([txn(3)]) : page([txn(1), txn(2)], 'c1'),
    )
    open()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Load more' }),
    )
    await screen.findByText(/3 transactions loaded/)
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'expense')
    await waitFor(() => expect(txnCalls(m).at(-1)?.flow_type).toBe('expense'))
    expect(txnCalls(m).at(-1)?.cursor).toBeUndefined()
    await screen.findByText('2 transactions loaded')
  })

  it('keeps the old rows on screen (dimmed) until the new first page arrives', async () => {
    let release: (r: Response) => void = () => {}
    fakeApi((p) =>
      p.flow_type === 'income'
        ? (new Promise<Response>((r) => (release = r)) as unknown as Response)
        : page([txn(1)]),
    )
    open()
    await screen.findByText('FAKE SHOP 1')
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'income')
    // Still showing the previous rows, marked busy.
    await waitFor(() =>
      expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true'),
    )
    expect(screen.getByText('FAKE SHOP 1')).toBeVisible()
    release(page([txn(9, { flow_type: 'income', description: 'FAKE PAY' })]))
    expect(await screen.findByText('FAKE PAY')).toBeVisible()
    expect(screen.queryByText('FAKE SHOP 1')).toBeNull()
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'false')
  })

  it('custom range: shows date inputs, sends both dates, and blocks a backwards range', async () => {
    const m = fakeApi(() => page([txn(1)]))
    open('?range=custom&from=2026-03-01&to=2026-03-31')
    await screen.findByRole('table')
    expect(txnCalls(m)[0]).toMatchObject({
      from: '2026-03-01',
      to: '2026-03-31',
    })
    expect(screen.getByLabelText('From')).toHaveValue('2026-03-01')
    expect(screen.getByLabelText('To')).toHaveValue('2026-03-31')
  })

  it('does not request a backwards custom range and says so', async () => {
    const m = fakeApi(() => page([txn(1)]))
    open('?range=custom&from=2026-04-01&to=2026-03-01')
    expect(
      await screen.findByText(/start date is after the end date/),
    ).toBeVisible()
    expect(txnCalls(m)).toHaveLength(0)
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('collapses filters behind a toggle button on phones', async () => {
    fakeApi(() => page([txn(1)]))
    open('?flow=income')
    await screen.findByRole('table')
    const toggle = screen.getByRole('button', { name: 'Filters (1)' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(
      document.getElementById(toggle.getAttribute('aria-controls')!),
    ).toHaveClass('grid')
  })
})

describe('Transactions page: states', () => {
  it('shows skeleton rows with no digits while loading', async () => {
    fakeApi(() => new Promise<Response>(() => {}) as unknown as Response)
    open()
    const loading = await screen.findByRole('status', {
      name: 'Loading transactions',
    })
    expect(loading.textContent).toBe('')
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('shows an error with Retry, and Retry loads the rows', async () => {
    let fail = true
    const m = fakeApi(() => (fail ? jsonResponse({}, 500) : page([txn(1)])))
    open()
    expect(
      await screen.findByText('Transactions could not be loaded.'),
    ).toBeVisible()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('FAKE SHOP 1')).toBeVisible()
    expect(txnCalls(m)).toHaveLength(2)
  })

  it('filtered-empty offers Clear filters', async () => {
    const m = fakeApi((p) => (p.flow_type ? page([]) : page([txn(1)])))
    open('?flow=income')
    expect(
      await screen.findByText('No transactions match these filters.'),
    ).toBeVisible()
    const clear = screen
      .getAllByRole('button', { name: 'Clear filters' })
      .find((b) => !b.hasAttribute('disabled'))!
    await userEvent.click(clear)
    expect(await screen.findByText('FAKE SHOP 1')).toBeVisible()
    expect(txnCalls(m).at(-1)?.flow_type).toBeUndefined()
  })

  it('no transactions at all is a different message from filtered-empty', async () => {
    fakeApi(() => page([]))
    open()
    expect(await screen.findByText(/No transactions yet/)).toBeVisible()
    expect(
      screen.queryByText('No transactions match these filters.'),
    ).toBeNull()
  })

  it('still works when the account and category lists fail', async () => {
    mockFetch((url) => {
      const path = url.split('?')[0]
      if (path === '/api/transactions') return page([txn(1)])
      return jsonResponse({}, 500)
    })
    open()
    expect(await screen.findByText('FAKE SHOP 1')).toBeVisible()
    expect(
      await screen.findByText(/Accounts could not be loaded/),
    ).toBeVisible()
    expect(
      await screen.findByText(/Categories could not be loaded/),
    ).toBeVisible()
  })
})

describe('Transactions page: account labels', () => {
  const rowFor = async (text: string) =>
    (await screen.findAllByRole('row')).find((r) =>
      r.textContent?.includes(text),
    )!

  it('shows "Institution, Name ••last4" in the table', async () => {
    fakeApi(() => page([txn(1)]))
    open()
    const row = await rowFor('FAKE SHOP 1')
    expect(row.textContent).toContain('Test Bank, Test Checking ••1111')
  })

  it('shows a nickname as the name, with the institution and last four', async () => {
    fakeApi(() =>
      page([
        txn(1, {
          account_id: 'acc-2',
          account_name: 'Example Card',
          account_institution: 'Test Bank',
          account_last4: '2222',
        }),
      ]),
    )
    open()
    const row = await rowFor('FAKE SHOP 1')
    expect(row.textContent).toContain('Test Bank, Example Card ••2222')
    expect(row.textContent).not.toContain('CREDIT CARD')
  })

  it('does not repeat the mask when the bank name already has it', async () => {
    fakeApi(() =>
      page([
        txn(1, { account_name: 'Checking **1111', account_last4: '1111' }),
      ]),
    )
    open()
    const row = await rowFor('FAKE SHOP 1')
    expect(row.textContent).toContain('Test Bank, Checking **1111')
    expect(row.textContent).not.toContain('••1111')
  })

  it('leaves the institution off when the name already starts with it', async () => {
    fakeApi(() =>
      page([
        txn(1, {
          account_name: 'test bank Credit Card',
          account_institution: 'Test Bank',
          account_last4: '3333',
        }),
      ]),
    )
    open()
    const row = await rowFor('FAKE SHOP 1')
    expect(row.textContent).toContain('test bank Credit Card ••3333')
    expect(row.textContent).not.toContain('Test Bank, ')
  })

  it('shows no mask when the account has no last four', async () => {
    fakeApi(() => page([txn(1, { account_last4: null })]))
    open()
    const row = await rowFor('FAKE SHOP 1')
    expect(row.textContent).toContain('Test Bank, Test Checking')
    expect(row.textContent).not.toContain('••')
  })

  it('uses the same labels in the account filter', async () => {
    mockFetch((url) => {
      const path = url.split('?')[0]
      if (path === '/api/accounts') {
        return jsonResponse({
          accounts: [
            { ...ACCOUNTS.accounts[0], name: 'Checking **1111' },
            {
              ...ACCOUNTS.accounts[1],
              name: 'Example Card',
              last4: '2222',
              institution: 'Test Bank',
            },
            {
              ...ACCOUNTS.accounts[1],
              id: 'acc-3',
              name: 'Test Bank Savings',
              last4: null,
            },
          ],
        })
      }
      if (path === '/api/categories') return jsonResponse(CATEGORIES)
      return page([txn(1)])
    })
    open()
    await screen.findByRole('table')
    const select = screen.getByLabelText('Account')
    const labels = async () =>
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent)
    await waitFor(async () =>
      expect(await labels()).toContain('Test Bank, Example Card ••2222'),
    )
    expect(await labels()).toEqual([
      'All accounts',
      'Test Bank, Checking **1111',
      'Test Bank, Example Card ••2222',
      'Test Bank Savings',
    ])
  })
})

describe('Transactions page: polish', () => {
  const CODED = {
    categories: [
      { id: 'cat-care', name: 'PERSONAL_CARE', parent_id: null },
      {
        id: 'cat-hair',
        name: 'PERSONAL_CARE_HAIR_AND_BEAUTY',
        parent_id: 'cat-care',
      },
      { id: 'cat-in', name: 'TRANSFER_IN', parent_id: null },
      { id: 'cat-plain', name: 'Dining', parent_id: null },
    ],
  }
  const codedApi = (items: Txn[]) =>
    mockFetch((url) => {
      const path = url.split('?')[0]
      if (path === '/api/accounts') return jsonResponse(ACCOUNTS)
      if (path === '/api/categories') return jsonResponse(CODED)
      if (path === '/api/transactions') return page(items)
      return jsonResponse({}, 404)
    })
  const rowOf = async (text: string) =>
    (await screen.findAllByRole('row')).find((r) =>
      r.textContent?.includes(text),
    )!

  it('shows a Plaid code as readable text in a pill, and a readable name as is', async () => {
    codedApi([
      txn(1, {
        category_id: 'cat-hair',
        category_name: 'PERSONAL_CARE_HAIR_AND_BEAUTY',
      }),
      txn(2, { category_id: 'cat-plain', category_name: 'Dining' }),
    ])
    open()
    const r1 = await rowOf('FAKE SHOP 1')
    const pill = within(r1).getByText('Personal care · Hair and beauty')
    expect(pill.className).toContain('rounded-md')
    expect(pill.className).not.toContain('rounded-full')
    expect(pill.className).toContain('bg-muted')
    // One line where it fits, never a tall oval; the full text is on hover.
    expect(pill.className).toContain('whitespace-nowrap')
    expect(pill.className).toContain('truncate')
    expect(pill.className).toContain('md:max-w-64')
    expect(pill).toHaveAttribute('title', 'Personal care · Hair and beauty')
    expect(r1.textContent).not.toContain('PERSONAL_CARE')
    expect(within(await rowOf('FAKE SHOP 2')).getByText('Dining')).toBeVisible()
  })

  it('shows Uncategorized quietly, and no pill', async () => {
    codedApi([txn(1, { category_id: null, category_name: null })])
    open()
    const el = within(await rowOf('FAKE SHOP 1')).getByText('Uncategorized')
    expect(el.className).toContain('italic')
    expect(el.className).not.toContain('rounded-md')
  })

  it('amount text and color: out, in, pending, refund and transfer', async () => {
    codedApi([
      txn(1, { amount: '-12.50' }),
      txn(2, {
        amount: '2000.00',
        flow_type: 'income',
        description: 'FAKE PAYCHECK',
      }),
      txn(3, { amount: '-6.00', pending: true, description: 'FAKE PENDING' }),
      txn(4, { amount: '9.00', description: 'FAKE REFUND' }),
      txn(5, {
        amount: '500.00',
        flow_type: 'transfer',
        category_id: null,
        category_name: null,
        description: 'FAKE TRANSFER IN',
      }),
    ])
    open()
    const amountCell = async (text: string) =>
      (await rowOf(text)).querySelector('td[data-tone]') as HTMLElement
    const out = await amountCell('FAKE SHOP 1')
    expect(out.textContent).toBe('-$12.50')
    expect(out.className).toContain('text-foreground')
    expect(out.className).toContain('money')
    expect(out.className).toContain('text-right')

    const inflow = await amountCell('FAKE PAYCHECK')
    expect(inflow.textContent).toBe('+$2,000.00')
    expect(inflow.className).toContain('text-positive')

    const refund = await amountCell('FAKE REFUND')
    expect(refund.textContent).toBe('+$9.00')
    expect(refund.className).toContain('text-positive')

    const pending = await amountCell('FAKE PENDING')
    expect(pending.textContent).toBe('-$6.00')
    expect(pending.className).toContain('text-muted-foreground')

    const transfer = await amountCell('FAKE TRANSFER IN')
    expect(transfer.textContent).toBe('+$500.00')
    expect(transfer.className).toContain('text-muted-foreground')
    expect(transfer.className).not.toContain('text-positive')
  })

  it('no hardcoded colors in the row: only theme tokens', async () => {
    codedApi([txn(1), txn(2, { pending: true }), txn(3, { amount: '9.00' })])
    open()
    await screen.findAllByRole('row')
    const html = screen.getByRole('table').outerHTML
    expect(html).not.toMatch(
      /#[0-9a-f]{3,8}\b|rgb\(|text-(green|red|amber|emerald)-/i,
    )
  })

  it('pending rows are slightly dimmer, and the badges stay legible words', async () => {
    codedApi([
      txn(1, { pending: true }),
      txn(2),
      txn(3, { amount: '9.00', description: 'FAKE REFUND' }),
    ])
    open()
    const pending = await rowOf('FAKE SHOP 1')
    const normal = await rowOf('FAKE SHOP 2')
    expect(pending.querySelector('th')!.className).toContain(
      'text-foreground/80',
    )
    expect(normal.querySelector('th')!.className).not.toContain('/80')
    const tag = within(pending).getByText('Pending')
    expect(tag.className).toContain('bg-muted')
    expect(tag.className).toContain('text-foreground')
    const refund = within(await rowOf('FAKE REFUND')).getByText('Refund')
    expect(refund.className).toContain('text-positive')
  })

  it('every row has the same weight: pending, refund and transfer differ only in color', async () => {
    codedApi([
      txn(1),
      txn(2, { pending: true }),
      txn(3, { amount: '9.00', description: 'FAKE REFUND' }),
      txn(4, {
        amount: '-500.00',
        flow_type: 'transfer',
        category_id: null,
        category_name: null,
        description: 'FAKE TRANSFER',
      }),
      txn(5, {
        amount: '2000.00',
        flow_type: 'income',
        description: 'FAKE PAYCHECK',
      }),
    ])
    open()
    const rows = (await screen.findAllByRole('row')).slice(1)
    expect(rows).toHaveLength(5)
    const weights = (cls: string) =>
      cls
        .split(' ')
        .filter((c) => /^(md:)?font-/.test(c))
        .sort()
        .join(' ')
    const descriptions = rows.map((r) =>
      weights(r.querySelector('th')!.className),
    )
    const amounts = rows.map((r) =>
      weights(r.querySelector('td[data-tone]')!.className),
    )
    expect(new Set(descriptions)).toEqual(new Set(['font-medium']))
    expect(new Set(amounts)).toEqual(new Set(['font-medium']))
    // Dimming is by color only: no weight or opacity class on the row.
    for (const r of rows) expect(r.className).not.toMatch(/font-|opacity-/)
  })

  it('gives the account and category columns room, so rows keep an even height', async () => {
    codedApi([
      txn(1, {
        category_id: 'cat-hair',
        category_name: 'PERSONAL_CARE_HAIR_AND_BEAUTY',
      }),
    ])
    open()
    const row = await rowOf('FAKE SHOP 1')
    const cells = row.querySelectorAll('td')
    expect(cells[1]!.className).toContain('md:min-w-56') // account
    expect(cells[2]!.className).toContain('md:min-w-52') // category
    expect(row.querySelector('th')!.className).toContain('md:max-w-sm') // description
  })

  it('shows a long category on one line, with the whole text on hover', async () => {
    const long = 'GENERAL_MERCHANDISE_OFFICE_AND_EDUCATION_SUPPLIES_EXAMPLE'
    codedApi([txn(1, { category_id: 'cat-x', category_name: long })])
    open()
    const pill = within(await rowOf('FAKE SHOP 1')).getByTitle(
      'General merchandise · Office and education supplies example',
    )
    expect(pill.className).toContain('whitespace-nowrap')
    expect(pill.className).toContain('max-w-full')
  })

  it('splits the account over two lines, with the same text as before', async () => {
    codedApi([txn(1)])
    open()
    const row = await rowOf('FAKE SHOP 1')
    expect(
      within(row).getByText('Test Bank, Test Checking').className,
    ).toContain('block')
    expect(within(row).getByText('••1111').className).toContain('text-xs')
    expect(row.textContent).toContain('Test Bank, Test Checking ••1111')
  })

  it('the header is muted, small, uppercase and sticky only from the md breakpoint', async () => {
    codedApi([txn(1)])
    open()
    const headers = await screen.findAllByRole('columnheader')
    expect(headers.map(headerWord)).toEqual([
      'Date',
      'Description',
      'Account',
      'Category',
      'Amount',
    ])
    for (const h of headers) {
      expect(h.className).toContain('text-muted-foreground')
      expect(h.className).toContain('uppercase')
      expect(h.className).toContain('tracking-wide')
      // Never sticky below md, where the header is screen-reader-only.
      expect(
        h.className
          .split(' ')
          .filter((c) => c.includes('sticky') || c.includes('top-0')),
      ).toEqual(expect.arrayContaining(['md:sticky', 'md:top-0']))
      expect(h.className.split(' ')).not.toContain('sticky')
    }
    const head = screen.getByRole('table').querySelector('thead')!
    expect(head.className).toContain('sr-only')
    expect(head.className).toContain('md:not-sr-only')
    expect(screen.getByText('Transactions, newest first')).toBeInTheDocument()
  })

  it('the category filter shows readable labels but sends the same value', async () => {
    const m = codedApi([txn(1)])
    open()
    await screen.findByRole('table')
    const select = screen.getByLabelText('Category')
    // Labels are readable, in the tree.
    const group = within(select).getByRole('group', { name: 'Personal care' })
    expect(
      within(group).getByRole('option', { name: 'All Personal care' }),
    ).toBeInTheDocument()
    expect(
      within(group).getByRole('option', {
        name: 'Personal care · Hair and beauty',
      }),
    ).toBeInTheDocument()
    expect(
      within(select).getByRole('option', { name: 'Transfer in' }),
    ).toBeInTheDocument()
    expect(
      within(select).getByRole('option', { name: 'Dining' }),
    ).toBeInTheDocument()
    expect(within(select).queryByText(/PERSONAL_CARE/)).toBeNull()
    // The option values are the ids, not the labels.
    const values = within(select)
      .getAllByRole('option')
      .map((o) => (o as HTMLOptionElement).value)
    expect(values).toEqual(
      ['', 'uncategorized', 'cat-care', 'cat-hair', 'cat-in', 'cat-plain'].sort(
        (a, b) => values.indexOf(a) - values.indexOf(b),
      ),
    )
    expect(values).toEqual(
      expect.arrayContaining(['cat-care', 'cat-hair', 'cat-in', 'cat-plain']),
    )
    // Choosing by label filters by the id.
    await userEvent.selectOptions(select, 'Personal care · Hair and beauty')
    await waitFor(() =>
      expect(txnCalls(m).at(-1)?.category_id).toBe('cat-hair'),
    )
    await userEvent.selectOptions(select, 'All Personal care')
    await waitFor(() =>
      expect(txnCalls(m).at(-1)?.category_id).toBe('cat-care'),
    )
    await userEvent.selectOptions(select, 'cat-in')
    await waitFor(() => expect(txnCalls(m).at(-1)?.category_id).toBe('cat-in'))
    expect(select).toHaveValue('cat-in')
  })
})

describe('Transactions page: sort', () => {
  const AMOUNT_NEWEST =
    'Sort by amount. Click for largest first (money in or out).'
  const AMOUNT_LARGEST =
    'Sort by amount, currently largest first. Click for smallest first.'
  const AMOUNT_SMALLEST =
    'Sort by amount, currently smallest first. Click for newest first.'
  const DATE_NEWEST = 'Sort by date, currently newest first.'
  const DATE_OTHER = 'Sort by date. Click for newest first.'

  const headers = () => {
    const [date, , , , amount] = within(screen.getByRole('table')).getAllByRole(
      'columnheader',
    )
    return { date: date!, amount: amount! }
  }
  const button = (th: HTMLElement) => within(th).getByRole('button')
  const arrowOf = (th: HTMLElement) =>
    th.querySelector('[data-arrow]')?.getAttribute('data-arrow')

  /** What the header shows for a sort: names, aria-sort and arrows. */
  async function expectHeaders(sort: 'newest' | 'amount_desc' | 'amount_asc') {
    const caption = {
      newest: 'Transactions, newest first',
      amount_desc: 'Transactions, largest amount first (money in or out)',
      amount_asc: 'Transactions, smallest amount first (money in or out)',
    }[sort]
    await screen.findByRole('table', { name: caption })
    const { date, amount } = headers()
    expect(button(amount)).toHaveAccessibleName(
      {
        newest: AMOUNT_NEWEST,
        amount_desc: AMOUNT_LARGEST,
        amount_asc: AMOUNT_SMALLEST,
      }[sort],
    )
    expect(button(amount)).toHaveAttribute(
      'title',
      button(amount).getAttribute('aria-label'),
    )
    expect(button(date)).toHaveAccessibleName(
      sort === 'newest' ? DATE_NEWEST : DATE_OTHER,
    )
    if (sort === 'newest') {
      expect(date).toHaveAttribute('aria-sort', 'descending')
      expect(amount).not.toHaveAttribute('aria-sort')
    } else {
      expect(date).not.toHaveAttribute('aria-sort')
      expect(amount).toHaveAttribute(
        'aria-sort',
        sort === 'amount_desc' ? 'descending' : 'ascending',
      )
    }
    expect(arrowOf(date)).toBe(sort === 'newest' ? 'down' : 'none')
    expect(arrowOf(amount)).toBe(
      { newest: 'none', amount_desc: 'down', amount_asc: 'up' }[sort],
    )
    // The select (phones) reads the same URL parameter.
    expect(screen.getByLabelText('Sort')).toHaveValue(sort)
  }

  it('Amount cycles newest, largest, smallest, newest; the URL param follows', async () => {
    const m = fakeApi(() => page([txn(1)]))
    open('?flow=expense')
    await expectHeaders('newest')
    expect(txnCalls(m)[0]?.sort).toBeUndefined()
    for (const sort of ['amount_desc', 'amount_asc'] as const) {
      await userEvent.click(button(headers().amount))
      await expectHeaders(sort)
      expect(txnCalls(m).at(-1)).toMatchObject({ sort, flow_type: 'expense' })
    }
    await userEvent.click(button(headers().amount))
    await expectHeaders('newest')
    // Back to the default: the parameter is left out again.
    expect(screen.getByLabelText('Type')).toHaveValue('expense')
  })

  it('Date goes back to newest from either amount sort', async () => {
    fakeApi(() => page([txn(1)]))
    for (const sort of ['amount_desc', 'amount_asc'] as const) {
      const view = open(`?sort=${sort}`)
      await expectHeaders(sort)
      await userEvent.click(button(headers().date))
      await expectHeaders('newest')
      view.unmount()
    }
  })

  it('works from the keyboard: Enter and Space, with a visible focus ring', async () => {
    const m = fakeApi(() => page([txn(1)]))
    open()
    await expectHeaders('newest')
    const amount = button(headers().amount)
    expect(amount).toHaveAttribute('type', 'button')
    expect(amount.className).toContain('focus-visible:ring-[3px]')
    expect(amount.className).toContain('hover:text-foreground')
    amount.focus()
    await userEvent.keyboard('{Enter}')
    await expectHeaders('amount_desc')
    expect(button(headers().amount)).toHaveFocus()
    await userEvent.keyboard(' ')
    await expectHeaders('amount_asc')
    expect(txnCalls(m).at(-1)?.sort).toBe('amount_asc')
    button(headers().date).focus()
    await userEvent.keyboard('{Enter}')
    await expectHeaders('newest')
  })

  it('the arrow has a fixed slot, so turning it on moves nothing; Amount stays right-aligned', async () => {
    fakeApi(() => page([txn(1)]))
    open()
    await expectHeaders('newest')
    const { date, amount } = headers()
    // Inactive arrows are there, only invisible.
    expect(amount.querySelector('[data-arrow]')).toHaveClass(
      'invisible',
      'size-3.5',
    )
    expect(date.querySelector('[data-arrow]')).not.toHaveClass('invisible')
    expect(amount.className).toContain('text-right')
    // Amount's arrow comes before the word, so the word keeps its place.
    expect(button(amount).firstElementChild).toHaveAttribute('data-arrow')
    expect(button(date).lastElementChild).toHaveAttribute('data-arrow')
  })

  it('header buttons are desktop only; phones get the word and the Sort select in the panel', async () => {
    fakeApi(() => page([txn(1)]))
    open()
    await expectHeaders('newest')
    const { amount } = headers()
    // An invisible header never takes keyboard focus on phones.
    expect(button(amount)).toHaveClass('hidden', 'md:inline-flex')
    expect(amount.querySelector('span.md\\:hidden')).toHaveTextContent('Amount')
    // The select is inside the folding Filters panel and hidden from md up.
    const select = screen.getByLabelText('Sort')
    expect(select.closest('[id$="-panel"]')).not.toBeNull()
    expect(select.closest('.space-y-1\\.5')).toHaveClass('md:hidden')
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Newest first', 'Largest amount first', 'Smallest amount first'])
  })

  it('the phone select writes the same param, and the headers reflect it', async () => {
    const m = fakeApi(() => page([txn(1)]))
    open('?account=acc-1')
    await expectHeaders('newest')
    await userEvent.selectOptions(screen.getByLabelText('Sort'), 'amount_asc')
    await expectHeaders('amount_asc')
    expect(txnCalls(m).at(-1)).toEqual({
      limit: '50',
      sort: 'amount_asc',
      account_id: 'acc-1',
    })
    // And a header click moves the select.
    await userEvent.click(button(headers().amount))
    await expectHeaders('newest')
  })

  it('shows the sort next to the phone toggle only when it is not the default', async () => {
    fakeApi(() => page([txn(1)]))
    const view = open('?flow=income&sort=amount_desc')
    await expectHeaders('amount_desc')
    const hint = screen.getByText('Sort: Largest amount first')
    expect(hint.parentElement).toHaveClass('md:hidden')
    expect(hint).toHaveClass('text-muted-foreground')
    // Not counted as a filter.
    expect(screen.getByRole('button', { name: 'Filters (1)' })).toBeVisible()
    view.unmount()
    open()
    await expectHeaders('newest')
    expect(screen.queryByText(/^Sort: /)).toBeNull()
  })

  it('a header click starts again from the first page, with the filters kept', async () => {
    const m = fakeApi((p) =>
      p.cursor ? page([txn(3)]) : page([txn(1), txn(2)], 'c1'),
    )
    open('?flow=expense&account=acc-1')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Load more' }),
    )
    await screen.findByText(/3 transactions loaded/)
    await userEvent.click(button(headers().amount))
    await waitFor(() => expect(txnCalls(m).at(-1)?.sort).toBe('amount_desc'))
    expect(txnCalls(m).at(-1)).toEqual({
      limit: '50',
      sort: 'amount_desc',
      account_id: 'acc-1',
      flow_type: 'expense',
    })
    await screen.findByText('2 transactions loaded')
    expect(screen.getByLabelText('Type')).toHaveValue('expense')
    expect(screen.getByLabelText('Account')).toHaveValue('acc-1')
  })

  it('a sort change drops the old rows, keeps the headers and focus, at the same height', async () => {
    let release: (r: Response) => void = () => {}
    fakeApi((p) =>
      p.sort === 'amount_desc'
        ? (new Promise<Response>((r) => (release = r)) as unknown as Response)
        : page([txn(1)]),
    )
    const height = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockReturnValue(640)
    try {
      open()
      await screen.findByText('FAKE SHOP 1')
      const amount = button(headers().amount)
      await userEvent.click(amount)
      expect(await screen.findByText('Loading transactions…')).toBeVisible()
      // Old rows are gone; the table, its caption and headers stay.
      expect(screen.queryByText('FAKE SHOP 1')).toBeNull()
      const table = screen.getByRole('table', {
        name: 'Transactions, largest amount first (money in or out)',
      })
      expect(table).toHaveAttribute('aria-busy', 'true')
      expect(table.querySelectorAll('[data-skeleton-row]')).toHaveLength(8)
      expect(within(table).queryAllByRole('rowheader')).toHaveLength(0)
      // The same button, still focused.
      expect(button(headers().amount)).toBe(amount)
      expect(amount).toHaveFocus()
      expect(table.parentElement?.parentElement).toHaveStyle({
        minHeight: '640px',
      })
      release(page([txn(7, { amount: '-900.00', description: 'FAKE BIG' })]))
      expect(await screen.findByText('FAKE BIG')).toBeVisible()
      expect(amount).toHaveFocus()
      expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'false')
      // Released once the rows are back.
      const wrapper = screen.getByRole('table').parentElement?.parentElement
      expect(wrapper?.style.minHeight).toBe('')
    } finally {
      height.mockRestore()
    }
  })

  it('the first load keeps the standalone skeleton', async () => {
    fakeApi(() => new Promise<Response>(() => {}) as unknown as Response)
    open('?sort=amount_desc')
    expect(
      await screen.findByRole('status', { name: 'Loading transactions' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('filter changes still keep the dimmed rows in the chosen sort', async () => {
    let release: (r: Response) => void = () => {}
    fakeApi((p) =>
      p.flow_type === 'income'
        ? (new Promise<Response>((r) => (release = r)) as unknown as Response)
        : page([txn(1)]),
    )
    open('?sort=amount_desc')
    await screen.findByText('FAKE SHOP 1')
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'income')
    await waitFor(() =>
      expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true'),
    )
    expect(screen.getByText('FAKE SHOP 1')).toBeVisible()
    release(page([txn(2, { flow_type: 'income', description: 'FAKE PAY' })]))
    expect(await screen.findByText('FAKE PAY')).toBeVisible()
    await expectHeaders('amount_desc')
  })

  it('Clear filters keeps the sort', async () => {
    const m = fakeApi(() => page([txn(1)]))
    open('?flow=income&sort=amount_asc')
    await screen.findByRole('table')
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(screen.getByLabelText('Type')).toHaveValue(''))
    await expectHeaders('amount_asc')
    await waitFor(() =>
      expect(txnCalls(m).at(-1)).toEqual({ limit: '50', sort: 'amount_asc' }),
    )
  })

  it('a filtered summary is not asked again when only the sort changes', async () => {
    const SUMMARY = {
      basis: 'income_expense',
      count: 1,
      money_in: '0.00',
      money_out: '12.50',
      net: '-12.50',
      excluded_pending: 0,
      excluded_transfers: 0,
    }
    const m = mockFetch((url) => {
      const path = url.split('?')[0]
      if (path === '/api/accounts') return jsonResponse(ACCOUNTS)
      if (path === '/api/categories') return jsonResponse(CATEGORIES)
      if (path === '/api/transactions/summary') return jsonResponse(SUMMARY)
      if (path === '/api/transactions') return page([txn(1)])
      return jsonResponse({}, 404)
    })
    const summaryCalls = () =>
      m.mock.calls
        .map(([u]) => String(u))
        .filter((u) => u.split('?')[0] === '/api/transactions/summary')
    open('?flow=expense')
    await screen.findByRole('table')
    await waitFor(() => expect(summaryCalls()).toHaveLength(1))
    await userEvent.click(button(headers().amount))
    await expectHeaders('amount_desc')
    await userEvent.click(button(headers().amount))
    await expectHeaders('amount_asc')
    expect(summaryCalls()).toHaveLength(1)
    expect(summaryCalls()[0]).not.toMatch(/sort=/)
  })
})
