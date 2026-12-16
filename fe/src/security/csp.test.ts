import { describe, expect, it } from 'vitest'
import { buildCsp, originOf } from './csp.ts'

describe('buildCsp', () => {
  it('allows only this origin by default', () => {
    const csp = buildCsp()
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("script-src 'self'")
    expect(csp).toContain("connect-src 'self'")
    expect(csp).not.toMatch(/connect-src[^;]*http/)
  })

  it('adds the API origin to connect-src only', () => {
    const csp = buildCsp('https://api.example.com')
    expect(csp).toContain("connect-src 'self' https://api.example.com")
    expect(csp.match(/api\.example\.com/g)).toHaveLength(1)
  })

  it('needs no unsafe relaxations and no remote sources', () => {
    const csp = buildCsp()
    expect(csp).not.toContain('unsafe-inline')
    expect(csp).not.toContain('unsafe-eval')
    expect(csp).not.toMatch(/https?:|\*/)
  })
})

describe('originOf', () => {
  it('reduces a URL to its origin', () => {
    expect(originOf('https://api.example.com/some/path?x=1')).toBe(
      'https://api.example.com',
    )
  })
  it('ignores empty and invalid values', () => {
    expect(originOf(undefined)).toBeUndefined()
    expect(originOf('')).toBeUndefined()
    expect(originOf('not a url')).toBeUndefined()
    expect(originOf('javascript:alert(1)')).toBeUndefined()
  })
})
