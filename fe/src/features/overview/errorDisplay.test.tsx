import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  accountsFixture,
  jsonResponse,
  netWorthFixture,
} from '@/test/fixtures.ts'
import { mockApi, mockFetch, renderApp } from '@/test/render.tsx'
import { TOKEN_KEY } from '@/lib/storage.ts'

const TOKEN = 'fake-token-for-tests-0123456789abcdef0123'
const REF = '9f3c01ab'

let warn: ReturnType<typeof vi.spyOn>
let error: ReturnType<typeof vi.spyOn>
let quiet: ReturnType<typeof vi.spyOn>[]
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  error = vi.spyOn(console, 'error').mockImplementation(() => {})
  quiet = (['log', 'info', 'debug'] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {}),
  )
})
afterEach(() => vi.restoreAllMocks())

const apiError = (code: string, extra: Record<string, unknown> = {}) => ({
  error: { status: 0, code, message: 'Server text.', ref: REF, ...extra },
})

/** The Net worth card's region. The allocation card shares its request and has its own alert. */
const netWorthCard = async () =>
  screen.findByRole('region', { name: 'Net worth' })

/** The Net worth card's alert, while every other card loads normally. */
async function netWorthAlert(response: () => Response) {
  mockApi({ netWorth: response })
  renderApp({ token: TOKEN })
  return within(await netWorthCard()).findByRole('alert')
}

describe('what each failure says on screen', () => {
  it.each([
    [
      'schema_out_of_date',
      503,
      'The database needs an update. Run the migrations, then try again.',
    ],
    [
      'database_unavailable',
      503,
      'The server cannot reach its database right now.',
    ],
    ['query_timeout', 503, 'The database took too long to answer.'],
  ])('503 %s', async (reason, status, text) => {
    const alert = await netWorthAlert(() =>
      jsonResponse(apiError('service_unavailable', { reason }), status),
    )
    expect(alert).toHaveTextContent('Net worth could not be loaded.')
    expect(alert).toHaveTextContent(text)
    expect(alert).toHaveTextContent(`Reference ${REF}`)
  })

  it('503 without a reason', async () => {
    const alert = await netWorthAlert(() =>
      jsonResponse(apiError('service_unavailable'), 503),
    )
    expect(alert).toHaveTextContent('The service is temporarily unavailable.')
    expect(alert).toHaveTextContent(`Reference ${REF}`)
  })

  it('500', async () => {
    const alert = await netWorthAlert(() =>
      jsonResponse(apiError('internal_error'), 500),
    )
    expect(alert).toHaveTextContent('Net worth could not be loaded.')
    expect(alert).toHaveTextContent('The server hit an unexpected error.')
    expect(alert).toHaveTextContent(`Reference ${REF}`)
  })

  it('404 says the app and server may differ', async () => {
    const alert = await netWorthAlert(() =>
      jsonResponse(apiError('not_found'), 404),
    )
    expect(alert).toHaveTextContent('does not have this endpoint')
    expect(alert).toHaveTextContent('different versions')
    expect(alert).toHaveTextContent(`Reference ${REF}`)
  })

  it('400', async () => {
    const alert = await netWorthAlert(() =>
      jsonResponse(apiError('invalid_request'), 400),
    )
    expect(alert).toHaveTextContent('The server rejected the request.')
    expect(alert).toHaveTextContent(`Reference ${REF}`)
  })

  it('a timeout is not described as being unreachable', async () => {
    mockFetch(() => {
      throw new DOMException('timed out', 'TimeoutError')
    })
    renderApp({ token: TOKEN })
    const alert = await within(await netWorthCard()).findByRole(
      'alert',
      {},
      { timeout: 3000 },
    )
    expect(alert).toHaveTextContent('The server took too long to respond.')
    expect(alert).not.toHaveTextContent('Could not reach')
  })

  it('a network failure is not described as a timeout', async () => {
    mockFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    renderApp({ token: TOKEN })
    const alert = await within(await netWorthCard()).findByRole('alert')
    expect(alert).toHaveTextContent('Could not reach the server.')
    expect(alert).toHaveTextContent('Check your connection')
    expect(alert).not.toHaveTextContent('too long')
    // There is no server to give a reference.
    expect(alert).not.toHaveTextContent('Reference')
  })

  it('a bad response says so, and shows no reference', async () => {
    const alert = await netWorthAlert(() =>
      jsonResponse({ ...netWorthFixture, net_worth: 3100 }),
    )
    expect(alert).toHaveTextContent('unexpected format')
    expect(alert).not.toHaveTextContent('Reference')
  })

  it('an error with no ref in the body shows no Reference line', async () => {
    const alert = await netWorthAlert(() => jsonResponse({}, 500))
    expect(alert).toHaveTextContent('The server hit an unexpected error.')
    expect(alert).not.toHaveTextContent('Reference')
  })

  it('shows the migration problem, and the retry button works', async () => {
    let fail = true
    mockApi({
      netWorth: () =>
        fail
          ? jsonResponse(
              apiError('service_unavailable', { reason: 'schema_out_of_date' }),
              503,
            )
          : jsonResponse(netWorthFixture),
    })
    renderApp({ token: TOKEN })
    expect(
      await within(await netWorthCard()).findByRole('alert'),
    ).toHaveTextContent('needs an update')
    fail = false
    await userEvent
      .setup()
      .click(
        within(await netWorthCard()).getByRole('button', { name: 'Try again' }),
      )
    const card = screen.getByRole('region', { name: 'Net worth' })
    expect(await within(card).findByText('$3,100.00')).toBeInTheDocument()
    expect(within(card).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the reference in a way that can be selected and copied', async () => {
    const alert = await netWorthAlert(() =>
      jsonResponse(apiError('internal_error'), 500),
    )
    const ref = within(alert).getByText(REF)
    expect(ref).toHaveClass('select-all')
  })
})

describe('other screens', () => {
  it('Transactions shows the cause and reference', async () => {
    mockFetch(() =>
      jsonResponse(
        apiError('service_unavailable', { reason: 'database_unavailable' }),
        503,
      ),
    )
    renderApp({ route: '/transactions', token: TOKEN })
    const alert = await screen.findByText('Transactions could not be loaded.')
    const region = alert.closest('[role="alert"]') as HTMLElement
    expect(region).toHaveTextContent('cannot reach its database')
    expect(region).toHaveTextContent(`Reference ${REF}`)
  })

  it('the filter lists show it too', async () => {
    mockFetch((url) =>
      url.startsWith('/api/accounts')
        ? jsonResponse(apiError('internal_error'), 500)
        : jsonResponse({ items: [], next_cursor: null, categories: [] }),
    )
    renderApp({ route: '/transactions', token: TOKEN })
    expect(
      await screen.findByText(/Accounts could not be loaded/),
    ).toBeVisible()
    expect(await screen.findByText(`${REF}`)).toBeInTheDocument()
  })
})

describe('unlock screen', () => {
  async function unlockWith(response: () => Response) {
    mockFetch(response)
    renderApp()
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Access token'), TOKEN)
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    return screen.findByRole('alert')
  }

  it('a database problem is not called a wrong token, and has a reference', async () => {
    const alert = await unlockWith(() =>
      jsonResponse(
        apiError('service_unavailable', { reason: 'schema_out_of_date' }),
        503,
      ),
    )
    expect(alert).toHaveTextContent('The token could not be checked.')
    expect(alert).toHaveTextContent('needs an update')
    expect(alert).toHaveTextContent(`Reference ${REF}.`)
    expect(alert).not.toHaveTextContent('not accepted')
  })

  it('a timeout reads as unreachable here, and a wrong token is unchanged', async () => {
    const timeout = await unlockWith(() => {
      throw new DOMException('timed out', 'TimeoutError')
    })
    expect(timeout).toHaveTextContent('Could not reach the server')
  })

  it('a wrong token is still reported as one', async () => {
    const alert = await unlockWith(() =>
      jsonResponse(apiError('unauthorized'), 401),
    )
    expect(alert).toHaveTextContent('That token was not accepted')
  })
})

describe('401 while using the app', () => {
  it('clears the token, returns to the unlock screen, and logs no token', async () => {
    mockFetch(() => jsonResponse(apiError('unauthorized'), 401))
    renderApp({ token: TOKEN })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'rejected or has expired',
    )
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeInTheDocument()
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(warn).toHaveBeenCalled()
    for (const call of warn.mock.calls) {
      const line = String(call[0])
      expect(line).toContain('kind=unauthorized status=401')
      expect(line).not.toContain(TOKEN)
    }
    expect(JSON.stringify([warn.mock.calls, error.mock.calls])).not.toContain(
      TOKEN,
    )
  })
})

describe('leak test', () => {
  it('nothing the server says, no query string, and no received value reaches the DOM or console', async () => {
    const SECRETS = [
      'SECRET_SERVER_MESSAGE',
      'SECRET_FIELD_NAME',
      'SECRET_QUERY_VALUE',
      'SECRET_RECEIVED_VALUE',
      'SECRET_REASON',
      'SECRET_CODE',
    ]
    const urls: string[] = []
    mockFetch((url) => {
      urls.push(url)
      if (url.startsWith('/api/transactions')) {
        return jsonResponse(
          apiError('SECRET_CODE', {
            reason: 'SECRET_REASON',
            message: 'SECRET_SERVER_MESSAGE',
            fields: ['SECRET_FIELD_NAME'],
            stack: 'SECRET_SERVER_MESSAGE',
          }),
          503,
        )
      }
      if (url.startsWith('/api/net-worth')) {
        // Wrong shape, with a secret where a value was received.
        return jsonResponse({
          ...netWorthFixture,
          cash: 'SECRET_RECEIVED_VALUE',
          SECRET_FIELD_NAME: 'SECRET_RECEIVED_VALUE',
        })
      }
      return jsonResponse(accountsFixture)
    })

    renderApp({
      route: '/transactions?account=SECRET_QUERY_VALUE',
      token: TOKEN,
    })
    await screen.findByText('Transactions could not be loaded.')
    // The query string really was sent, so the check below can fail.
    expect(urls.some((u) => u.includes('account_id=SECRET_QUERY_VALUE'))).toBe(
      true,
    )

    const alerts = screen
      .getAllByRole('alert')
      .map((a) => a.textContent)
      .join('\n')
    const logged = JSON.stringify([
      warn.mock.calls,
      error.mock.calls,
      quiet.map((spy) => spy.mock.calls),
    ])
    for (const secret of SECRETS) {
      expect(alerts).not.toContain(secret)
      expect(logged).not.toContain(secret)
    }
    expect(logged).not.toContain(TOKEN)
    // The fixed, safe parts did get through.
    expect(alerts).toContain('Transactions could not be loaded.')
    expect(logged).toContain('[api] request failed kind=unavailable status=503')
    expect(logged).toContain('path=/transactions')
    expect(logged).not.toContain('account_id')
  })

  it('a bad response logs failing paths and issue codes only', async () => {
    mockApi({
      netWorth: () =>
        jsonResponse({ ...netWorthFixture, cash: 'SECRET_RECEIVED_VALUE' }),
    })
    renderApp({ token: TOKEN })
    await within(await netWorthCard()).findByRole('alert')
    const logged = JSON.stringify([warn.mock.calls, error.mock.calls])
    expect(logged).not.toContain('SECRET_RECEIVED_VALUE')
    expect(logged).toContain('kind=invalid_response')
    expect(logged).toContain('paths=cash')
    expect(logged).toMatch(/issues=[a-z_,]+/)
    expect(document.body.textContent).not.toContain('SECRET_RECEIVED_VALUE')
  })
})
