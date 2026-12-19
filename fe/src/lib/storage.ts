/**
 * Browser storage, wrapped so a blocked or full storage never crashes the app
 * (private modes, disabled cookies and quota errors all throw).
 *
 * The access token lives in sessionStorage by default (gone when the tab
 * closes) or in localStorage when the user ticks "remember on this device".
 * It is never placed in a VITE_* variable, a URL, or a log line.
 */

export type StorageKind = 'session' | 'local'

export const TOKEN_KEY = 'pfd.token'
export const THEME_KEY = 'pfd.theme'

function area(kind: StorageKind): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage
  } catch {
    return null
  }
}

function read(kind: StorageKind, key: string): string | null {
  try {
    return area(kind)?.getItem(key) ?? null
  } catch {
    return null
  }
}

function write(kind: StorageKind, key: string, value: string): boolean {
  try {
    const storage = area(kind)
    if (!storage) return false
    storage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

function remove(kind: StorageKind, key: string): void {
  try {
    area(kind)?.removeItem(key)
  } catch {
    // Nothing to do: the value is simply not stored.
  }
}

export type StoredToken = { token: string; remembered: boolean }

/** The saved token, if any. Session storage wins over local storage. */
export function loadToken(): StoredToken | null {
  const session = read('session', TOKEN_KEY)
  if (session) return { token: session, remembered: false }
  const local = read('local', TOKEN_KEY)
  if (local) return { token: local, remembered: true }
  return null
}

/** Save the token in exactly one storage, clearing the other. */
export function saveToken(token: string, remember: boolean): void {
  // An empty token (the development bypass) is never stored, so it can never
  // be "remembered": a reload asks again.
  if (token === '') {
    clearToken()
    return
  }
  const keep: StorageKind = remember ? 'local' : 'session'
  const drop: StorageKind = remember ? 'session' : 'local'
  remove(drop, TOKEN_KEY)
  write(keep, TOKEN_KEY, token)
}

/** Remove the token from both storages. */
export function clearToken(): void {
  remove('session', TOKEN_KEY)
  remove('local', TOKEN_KEY)
}

export function loadThemePreference(): string | null {
  return read('local', THEME_KEY)
}

export function saveThemePreference(value: string): void {
  write('local', THEME_KEY, value)
}
