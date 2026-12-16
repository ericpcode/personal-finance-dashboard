# fe

Frontend for the personal finance dashboard: a React + TypeScript app built with Vite. It holds the dashboard and the AI chat UI.

## Scripts

Run these from `fe/`, or from the repo root with `npm --prefix fe run <script>`.

| Script              | What it does                       |
| ------------------- | ---------------------------------- |
| `npm run dev`       | Start the Vite dev server          |
| `npm run build`     | Typecheck and build to `dist/`     |
| `npm run test`      | Run tests once with Vitest (jsdom) |
| `npm run lint`      | Lint with ESLint                   |
| `npm run typecheck` | Run TypeScript without emitting    |
| `npm run format`    | Format with Prettier               |

This project is separate from `be/`. Don't import source files across the two.
