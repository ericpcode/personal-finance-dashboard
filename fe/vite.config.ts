import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import { buildCsp, originOf } from './src/security/csp.ts'

/** Inject the Content-Security-Policy meta tag into the production HTML only. */
function cspPlugin(apiOrigin: string | undefined): Plugin {
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: buildCsp(apiOrigin),
          },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // Dev and preview forward /api to the backend, so the backend needs no CORS.
  // This target is read here only; it is never bundled into the app.
  const apiTarget = env.DEV_API_TARGET || 'http://127.0.0.1:3000'
  const proxy = { '/api': { target: apiTarget, changeOrigin: false } }

  return {
    plugins: [
      react(),
      tailwindcss(),
      cspPlugin(originOf(env.VITE_API_BASE_URL)),
    ],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    server: { proxy },
    preview: { proxy },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
    },
  }
})
