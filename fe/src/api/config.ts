/**
 * Where the API lives. By default requests go to the same origin under /api
 * (the Vite dev proxy forwards them in development; production routes /api to
 * the backend). Set VITE_API_BASE_URL only when the API is on another origin.
 * This is a URL, never a secret: the access token is typed by the user.
 */
export const API_BASE_URL: string = (
  import.meta.env.VITE_API_BASE_URL ?? ''
).replace(/\/+$/, '')

/**
 * True only under the Vite dev server (mode "development"): production builds
 * and tests are "production" and "test". This is a convenience for the unlock
 * screen and nothing more: it lets an empty token be sent. The SERVER decides
 * whether an empty token is accepted (it does so only in a development setup
 * that opted in; see docs/API.md), so this can never unlock anything.
 */
export function allowEmptyToken(): boolean {
  return import.meta.env.MODE === 'development'
}

/**
 * True when the build was made with VITE_DEMO=true: fake data, no network
 * calls. A function so tests can switch it with vi.stubEnv.
 */
export function isDemoOnly(): boolean {
  return import.meta.env.VITE_DEMO === 'true'
}
