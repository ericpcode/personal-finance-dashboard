import { useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { isDemoOnly } from '@/api/config.ts'
import { createHttpClient } from '@/api/client.ts'
import { createLazyDemoClient } from '@/api/demoClient.ts'
import type { ApiClient } from '@/api/types.ts'
import { clearToken, loadToken, saveToken } from '@/lib/storage.ts'

export const REJECTED_MESSAGE =
  'Your access token was rejected or has expired. Enter it again to continue.'

type Session =
  { mode: 'locked' } | { mode: 'live'; token: string } | { mode: 'demo' }

type AuthContextValue = {
  /** False on the unlock screen. */
  unlocked: boolean
  isDemo: boolean
  /** True when the build is demo-only (VITE_DEMO=true), so demo cannot be exited. */
  demoOnly: boolean
  /** Why the app is locked, if it was locked by a rejection. */
  notice: string | null
  /** The API client for the current session, or null while locked. */
  client: ApiClient | null
  /** Accept a token the caller has already verified. */
  unlock: (token: string, remember: boolean) => void
  startDemo: () => void
  /** Forget the token and cached data, and return to the unlock screen. */
  lock: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

function initialSession(): Session {
  if (isDemoOnly()) return { mode: 'demo' }
  const stored = loadToken()
  return stored ? { mode: 'live', token: stored.token } : { mode: 'locked' }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [session, setSession] = useState<Session>(initialSession)
  const [notice, setNotice] = useState<string | null>(null)

  const lockWith = useCallback(
    (message: string | null) => {
      clearToken()
      queryClient.clear()
      setNotice(message)
      setSession(isDemoOnly() ? { mode: 'demo' } : { mode: 'locked' })
    },
    [queryClient],
  )

  const unlock = useCallback(
    (token: string, remember: boolean) => {
      saveToken(token, remember && token !== '')
      queryClient.clear()
      setNotice(null)
      setSession({ mode: 'live', token })
    },
    [queryClient],
  )

  const startDemo = useCallback(() => {
    clearToken()
    queryClient.clear()
    setNotice(null)
    setSession({ mode: 'demo' })
  }, [queryClient])

  const token = session.mode === 'live' ? session.token : null
  const client = useMemo<ApiClient | null>(() => {
    if (session.mode === 'demo') return createLazyDemoClient()
    if (token === null) return null
    // Any 401 (not only on the unlock screen) clears the token and locks.
    return createHttpClient({
      token,
      onUnauthorized: () => lockWith(REJECTED_MESSAGE),
    })
  }, [session.mode, token, lockWith])

  const value = useMemo<AuthContextValue>(
    () => ({
      unlocked: session.mode !== 'locked',
      isDemo: session.mode === 'demo',
      demoOnly: isDemoOnly(),
      notice,
      client,
      unlock,
      startDemo,
      lock: () => lockWith(null),
    }),
    [session.mode, notice, client, unlock, startDemo, lockWith],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}

/** The API client for the signed-in session. Only call below the unlock gate. */
// eslint-disable-next-line react-refresh/only-export-components
export function useApi(): ApiClient {
  const { client } = useAuth()
  if (!client) throw new Error('useApi was called while the app is locked')
  return client
}
