/**
 * Content-Security-Policy for the production build.
 *
 * Only this app's own files are allowed, plus the API origin when the API
 * lives on a different origin (VITE_API_BASE_URL). Nothing here needs
 * 'unsafe-inline' or 'unsafe-eval': Tailwind compiles to a stylesheet file,
 * and ECharts (canvas renderer) styles elements through the CSS object model,
 * which CSP does not block.
 *
 * A <meta> tag cannot carry frame-ancestors, report-uri or sandbox; the host
 * should send those as real headers (see docs/ARCHITECTURE.md).
 */
export function buildCsp(apiOrigin?: string): string {
  const connect = ["'self'"]
  if (apiOrigin) connect.push(apiOrigin)
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    `connect-src ${connect.join(' ')}`,
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ')
}

/**
 * The same policy as an HTTP header, which (unlike the <meta> tag) can also
 * say frame-ancestors. Served by the web image's nginx (fe/nginx/).
 */
export function buildCspHeader(apiOrigin?: string): string {
  return `${buildCsp(apiOrigin)}; frame-ancestors 'none'`
}

/**
 * An nginx config line that sends the header. Inside a double-quoted nginx
 * string a double quote, a backslash, or a dollar sign (nginx expands it as a
 * variable) would change the meaning, so a value holding one is refused. The
 * policy built here never does.
 */
export function cspNginxSnippet(apiOrigin?: string): string {
  const value = buildCspHeader(apiOrigin)
  if (/["\\$\n]/.test(value)) {
    throw new Error('CSP value cannot be written as an nginx string')
  }
  return `add_header Content-Security-Policy "${value}" always;\n`
}

/** Reduce a base URL such as "https://api.example.com/x" to its origin. */
export function originOf(baseUrl: string | undefined): string | undefined {
  if (!baseUrl) return undefined
  try {
    const url = new URL(baseUrl)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    return url.origin
  } catch {
    return undefined
  }
}
