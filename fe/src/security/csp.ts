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
