// Applies the saved theme before first paint so there is no light/dark flash.
// A separate file (not inline) because the Content-Security-Policy allows
// scripts from this origin only. Keep the storage key in step with
// THEME_KEY in src/lib/storage.ts.
try {
  var saved = localStorage.getItem('pfd.theme')
  var dark =
    saved === 'dark' ||
    ((saved === null || saved === 'system') &&
      window.matchMedia('(prefers-color-scheme: dark)').matches)
  if (dark) document.documentElement.classList.add('dark')
} catch (e) {
  // Storage blocked: the app falls back to the system preference.
}
