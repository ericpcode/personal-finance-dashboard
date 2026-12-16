# db/queries

Read-only query functions behind the `/api` routes (`be/src/routes/`). Each takes a database handle and checked parameters, and returns plain objects. The AI chat tools will call these same functions. Money and dates come back as strings, exactly as stored, and sums are done in SQL or in integer cents, never as floats. These functions never read `plaid_items` (tokens). See `docs/API.md`.
