/// <reference types="vite/client" />

// Build-time settings. None of these may hold a secret: everything starting
// with VITE_ is embedded in the built files. The access token is typed by the
// user on the unlock screen and is never configured here.
interface ImportMetaEnv {
  /** Origin of the API when it is not served from this origin (optional). */
  readonly VITE_API_BASE_URL?: string
  /** "true" builds a demo-only app: fake data, no network calls. */
  readonly VITE_DEMO?: string
  /** IANA time zone that decides "which month is now" (default America/New_York). */
  readonly VITE_APP_TIMEZONE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
