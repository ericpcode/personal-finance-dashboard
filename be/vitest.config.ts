import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Migrates the test database once, before test files run in parallel.
    globalSetup: ['test/globalSetup.ts'],
    // The app writes one structured line per request. Tests make hundreds, so
    // keep them out of the output. This only hides printing: a test that spies
    // on the console still sees every line.
    onConsoleLog: (log) => (log.startsWith('level=') ? false : undefined),
  },
})
