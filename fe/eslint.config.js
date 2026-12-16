import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig([
  globalIgnores(['dist', 'coverage']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
      prettier,
    ],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.browser,
    },
  },
  {
    // shadcn/ui components export their variant helpers next to the component.
    files: ['src/components/ui/**'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  {
    // Money arrives as strings and the backend computes every total. Turning
    // a string into a JavaScript number is how precision is lost, so it is
    // banned in app code. The one exception, lib/chartNumber.ts, feeds charts.
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/lib/chartNumber.ts',
      'src/lib/time.ts', // dates, not money
      'src/**/*.test.{ts,tsx}',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'CallExpression[callee.name=/^(Number|parseFloat|parseInt)$/]',
          message:
            'Do not convert strings to numbers: money stays a string (use formatMoney). For a chart, use toChartNumber.',
        },
        {
          selector:
            "CallExpression[callee.object.name='Number'][callee.property.name=/^(parseFloat|parseInt)$/]",
          message:
            'Do not convert strings to numbers: money stays a string (use formatMoney). For a chart, use toChartNumber.',
        },
      ],
    },
  },
])
