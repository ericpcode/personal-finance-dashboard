import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearToken,
  loadThemePreference,
  loadToken,
  saveThemePreference,
  saveToken,
  TOKEN_KEY,
} from './storage.ts'

describe('token storage', () => {
  it('stores in sessionStorage by default', () => {
    saveToken('abc', false)
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBe('abc')
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(loadToken()).toEqual({ token: 'abc', remembered: false })
  })

  it('stores in localStorage when remembered, and clears the session copy', () => {
    saveToken('old', false)
    saveToken('abc', true)
    expect(window.localStorage.getItem(TOKEN_KEY)).toBe('abc')
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(loadToken()).toEqual({ token: 'abc', remembered: true })
  })

  it('moves back to session only when remember is turned off', () => {
    saveToken('abc', true)
    saveToken('abc', false)
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBe('abc')
  })

  it('clears both storages', () => {
    window.sessionStorage.setItem(TOKEN_KEY, 'a')
    window.localStorage.setItem(TOKEN_KEY, 'b')
    clearToken()
    expect(loadToken()).toBeNull()
  })
})

describe('when storage is blocked', () => {
  afterEach(() => vi.restoreAllMocks())

  it('does not throw if reading storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(loadToken()).toBeNull()
    expect(loadThemePreference()).toBeNull()
  })

  it('does not throw if writing or removing throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => saveToken('abc', true)).not.toThrow()
    expect(() => clearToken()).not.toThrow()
    expect(() => saveThemePreference('dark')).not.toThrow()
  })

  it('does not throw if the storage objects themselves are inaccessible', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new Error('denied')
    })
    expect(loadToken()).toBeNull()
    expect(() => saveToken('abc', false)).not.toThrow()
  })
})

describe('an empty token (the development bypass)', () => {
  afterEach(() => clearToken())

  it('is never written, even when remembered', () => {
    saveToken('', true)
    saveToken('', false)
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(loadToken()).toBeNull()
  })

  it('removes a token that was stored before', () => {
    saveToken('abc', true)
    saveToken('', true)
    expect(loadToken()).toBeNull()
  })

  it('reads a stored empty string as no token (so a reload locks)', () => {
    window.localStorage.setItem(TOKEN_KEY, '')
    window.sessionStorage.setItem(TOKEN_KEY, '')
    expect(loadToken()).toBeNull()
  })
})
