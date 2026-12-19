# imports

CSV import for backfilling an account's history (see `docs/IMPORT.md`).

- `csv.ts`: a small strict CSV reader (BOM, CRLF, quoted fields).
- `formats.ts`: the `ImportFormat` interface (exact header plus a row parser).
- `capitalOneCard.ts`: the one format today, `capitalone-card`, with its fixed bank-category-to-Plaid-category map.
- `dedupe.ts`: the deterministic `dedupe_key` of an imported row.

The database side is `be/src/jobs/importCsv.ts`; the command is `be/scripts/importCsv.ts`. Statement (PDF) parsing doesn't exist yet.
