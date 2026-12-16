import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Migrates the test database once, before test files run in parallel.
    globalSetup: ['test/globalSetup.ts'],
  },
})
