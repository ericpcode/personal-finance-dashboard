import { describe, expect, it } from 'vitest'
import { buildCsp, buildCspHeader, cspNginxSnippet, originOf } from './csp.ts'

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

describe('buildCspHeader', () => {
  it('is the meta policy plus frame-ancestors none, and nothing else', () => {
    expect(buildCspHeader()).toBe(`${buildCsp()}; frame-ancestors 'none'`)
    expect(buildCspHeader('https://api.example.com')).toBe(
      `${buildCsp('https://api.example.com')}; frame-ancestors 'none'`,
    )
  })

  it('keeps the same-origin default the web image uses', () => {
    const header = buildCspHeader()
    expect(header).toContain("connect-src 'self';")
    expect(header).toContain("default-src 'none'")
    expect(header).not.toMatch(/unsafe-|https?:\/\/|\*/)
    expect(header.match(/frame-ancestors/g)).toHaveLength(1)
  })
})

describe('cspNginxSnippet', () => {
  it('is one add_header line with the header value, ending in a newline', () => {
    const snippet = cspNginxSnippet()
    expect(snippet).toBe(
      `add_header Content-Security-Policy "${buildCspHeader()}" always;\n`,
    )
    expect(snippet.trimEnd().split('\n')).toHaveLength(1)
  })

  it('holds nothing nginx would treat specially inside a quoted string', () => {
    const value = /"(.*)"/.exec(cspNginxSnippet())?.[1] ?? ''
    expect(value).not.toMatch(/["\\$\n]/)
  })

  it('refuses a value that would break out of the string', () => {
    // An API origin is reduced by originOf first, so this cannot happen from
    // the build; the check is the second line of defence.
    expect(() => cspNginxSnippet('https://a.example/";x')).toThrow(
      /nginx string/,
    )
  })
})
