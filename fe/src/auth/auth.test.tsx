import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  accountsFixture,
  jsonResponse,
  netWorthFixture,
} from '@/test/fixtures.ts'
import { mockFetch, renderApp } from '@/test/render.tsx'
import { TOKEN_KEY } from '@/lib/storage.ts'

const GOOD = 'good-fake-token-for-tests-0123456789abcdef'
const BAD = 'bad-fake-token-for-tests-0123456789abcdef'

/** A fake server that accepts only GOOD. */
function fakeServer() {
  return mockFetch((url, init) => {
    const auth = (init.headers as Record<string, string>).Authorization
    if (auth !== `Bearer ${GOOD}`) return jsonResponse({}, 401)
    if (url.startsWith('/api/net-worth')) return jsonResponse(netWorthFixture)
    return jsonResponse(accountsFixture)
  })
}

async function typeToken(token: string) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Access token'), token)
  return user
}

describe('unlock screen', () => {
  it('starts locked when no token is stored, and makes no request', () => {
    const fetchMock = fakeServer()
    renderApp()
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('accepts a good token, verifies it, and shows the app', async () => {
    const fetchMock = fakeServer()
    renderApp()
    const user = await typeToken(GOOD)
    await user.click(screen.getByRole('button', { name: 'Unlock' }))

    expect(
      await screen.findByRole('heading', { name: 'Overview' }),
    ).toBeInTheDocument()
    // The first request was the cheap verification call, with the token.
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/accounts')
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${GOOD}`,
    )
  })

  it('rejects a bad token with a message and stores nothing', async () => {
    fakeServer()
    renderApp()
    const user = await typeToken(BAD)
    await user.click(screen.getByRole('button', { name: 'Unlock' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That token was not accepted',
    )
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeEnabled()
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull()
  })

  it('does not call a down server a wrong token', async () => {
    mockFetch(() => jsonResponse({}, 503))
    renderApp()
    const user = await typeToken(GOOD)
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    // The server answered, so say that, and give its reference if it sent one.
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The token could not be checked. The service is temporarily unavailable.',
    )
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull()
  })

  it('does not call a server that cannot be reached a wrong token', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    renderApp()
    const user = await typeToken(GOOD)
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not reach the server',
    )
  })

  it('asks for a token when the field is empty, without a request', async () => {
    const fetchMock = fakeServer()
    renderApp()
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Enter your access token',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('hides the token as it is typed', () => {
    renderApp()
    expect(screen.getByLabelText('Access token')).toHaveAttribute(
      'type',
      'password',
    )
  })
})

describe('remember on this device', () => {
  it('uses sessionStorage by default', async () => {
    fakeServer()
    renderApp()
    const user = await typeToken(GOOD)
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByRole('heading', { name: 'Overview' })
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBe(GOOD)
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull()
  })

  it('uses localStorage when ticked', async () => {
    fakeServer()
    renderApp()
    const user = await typeToken(GOOD)
    await user.click(screen.getByLabelText('Remember on this device'))
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByRole('heading', { name: 'Overview' })
    expect(window.localStorage.getItem(TOKEN_KEY)).toBe(GOOD)
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull()
  })

  it('does not store the token when verification fails, even if ticked', async () => {
    fakeServer()
    renderApp()
    const user = await typeToken(BAD)
    await user.click(screen.getByLabelText('Remember on this device'))
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByRole('alert')
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull()
  })

  it('skips the unlock screen when a token is already stored', async () => {
    fakeServer()
    renderApp({ token: GOOD })
    expect(
      await screen.findByRole('heading', { name: 'Overview' }),
    ).toBeInTheDocument()
  })
})

describe('401 handling', () => {
  it('clears the token and returns to the unlock screen with a message', async () => {
    mockFetch(() => jsonResponse({}, 401))
    renderApp({ token: GOOD })

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'rejected or has expired',
    )
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeInTheDocument()
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull()
  })

  it('clears a remembered token too', async () => {
    mockFetch(() => jsonResponse({}, 401))
    window.localStorage.setItem(TOKEN_KEY, GOOD)
    renderApp()
    await screen.findByRole('alert')
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull()
  })
})

describe('lock button', () => {
  it('clears the token and shows the unlock screen', async () => {
    fakeServer()
    renderApp({ token: GOOD })
    await screen.findByRole('heading', { name: 'Overview' })

    await userEvent.setup().click(screen.getByRole('button', { name: /lock/i }))

    expect(
      await screen.findByRole('button', { name: 'Unlock' }),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull(),
    )
    expect(screen.queryByText('$3,100.00')).not.toBeInTheDocument()
  })
})

/**
 * Development: the unlock screen may send an empty token. Only the server can
 * accept it; these tests stand in for a server that does, and for one that
 * does not. (Mode is "test" everywhere else, where an empty field is refused
 * on the page, without a request.)
 */
describe('unlock screen: empty token in a development build', () => {
  /** A fake server that accepts only a request with no Authorization. */
  function openServer() {
    return mockFetch((url, init) => {
      const auth = (init.headers as Record<string, string>).Authorization
      if (auth !== undefined) return jsonResponse({}, 401)
      if (url.startsWith('/api/net-worth')) return jsonResponse(netWorthFixture)
      return jsonResponse(accountsFixture)
    })
  }

  it('sends no Authorization header and unlocks when the server allows it', async () => {
    vi.stubEnv('MODE', 'development')
    const fetchMock = openServer()
    renderApp()
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Unlock' }))
    expect(
      await screen.findByRole('heading', { name: 'Overview' }),
    ).toBeInTheDocument()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/accounts')
    expect(init?.headers as Record<string, string>).not.toHaveProperty(
      'Authorization',
    )
    vi.unstubAllEnvs()
  })

  it('shows a clear message when the server does not accept an empty token', async () => {
    vi.stubEnv('MODE', 'development')
    fakeServer() // accepts only GOOD, like production
    renderApp()
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'did not accept an empty token',
    )
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeEnabled()
    vi.unstubAllEnvs()
  })

  it('never stores an empty token, even with "Remember" ticked, and asks again after a reload', async () => {
    vi.stubEnv('MODE', 'development')
    openServer()
    const { unmount } = renderApp()
    const user = userEvent.setup()
    await user.click(screen.getByLabelText('Remember on this device'))
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByRole('heading', { name: 'Overview' })
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull()
    unmount()
    renderApp()
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeInTheDocument()
    vi.unstubAllEnvs()
  })

  it('is not offered in a production build or in tests: an empty field is refused on the page', async () => {
    for (const mode of ['production', 'test']) {
      vi.stubEnv('MODE', mode)
      const fetchMock = openServer()
      const { unmount } = renderApp()
      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Unlock' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Enter your access token',
      )
      expect(fetchMock).not.toHaveBeenCalled()
      expect(screen.queryByText(/Development build/)).toBeNull()
      unmount()
      vi.unstubAllEnvs()
    }
  })

  it('still sends a typed token as before', async () => {
    vi.stubEnv('MODE', 'development')
    const fetchMock = fakeServer()
    renderApp()
    const user = await typeToken(GOOD)
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByRole('heading', { name: 'Overview' })
    expect(
      (fetchMock.mock.calls[0][1]?.headers as Record<string, string>)
        .Authorization,
    ).toBe(`Bearer ${GOOD}`)
    vi.unstubAllEnvs()
  })
})
