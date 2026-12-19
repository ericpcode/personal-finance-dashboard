# CSV import

Plaid gave only part of a card's history, so `import:csv` backfills one credit card account from the bank's own CSV export. Today there is one format, `capitalone-card`. The owner runs it; Claude and tests never run it against Neon or real data, and Claude never opens the real file.

## Order of steps

1. Apply the migration first: `npm --prefix be run db:migrate`. It adds a unique index that keeps an imported row from being stored twice (partial: only rows with `source = 'csv'`, so Plaid rows can't break it). The first import needs it.
2. Dry run. Nothing is written:

   ```
   npm --prefix be run import:csv -- <file> <account-uuid>
   ```

3. Read the counts and the per-month list. Check that the range looks right.
4. Apply. Everything is written in one database transaction, so it is all or nothing:

   ```
   npm --prefix be run import:csv -- <file> <account-uuid> --apply
   ```

5. See what classification would change: `npm --prefix be run classify:run -- --dry-run`. Review the counts.
6. Then classify: `npm --prefix be run classify:run`.
7. Compare one purchase's date with Capital One's own view (see "Which date").

Running step 4 again imports 0 rows. A corrected file only adds the rows that are missing.

## Options

- `<file>`: the CSV. The header line must be exactly `Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit`, or the run refuses.
- `<account-uuid>`: the card's account id. It must exist and be a `credit` account with `last4` set.
- `--apply`: write. Without it the run only counts.
- `--cutoff YYYY-MM-DD`: only rows dated strictly before this day are imported. It can only lower the cutoff, never raise it.

## The cutoff

Rows are imported only if dated strictly before the earliest Plaid transaction on that account. Rows already imported from a CSV don't move it, so re-running is a no-op and a corrected file can fill a gap. If the account has no Plaid transactions, `--cutoff` is required.

The dry run prints the cutoff day and, per month (`YYYY-MM`), how many rows would be imported, so you can check the range at a glance.

## What is read

- UTF-8 with or without a byte order mark, CRLF or LF, quoted fields with commas, blank lines.
- Dates as `YYYY-MM-DD` or `MM/DD/YYYY` (two digits each), real calendar dates only.
- Exactly one of Debit and Credit is filled, as a plain decimal (no sign, `$`, thousands comma or more than 2 decimals). Debit is money out and is stored negative; Credit is money in and is stored positive. Zero is accepted (`0.00`). Amounts are exact cents, never floats.
- `Card No.` is read as its last four digits. Every row must match the account's `last4`. More than one card number in the file, or a mismatch, refuses the whole run.
- Capital One's own `Category` column is mapped to a Plaid category by a fixed table (see "Categories" below).
- Any invalid row aborts the whole run and prints only how many rows were invalid, by kind.

## Which date

The Plaid sync stores Plaid's `date` field, which for a posted transaction is the posting date. So the import uses the CSV's **Posted Date**. This follows Plaid's documented meaning; it hasn't been checked against real data. After the import, compare one purchase that is in both Plaid and Capital One's own view and confirm both show the same date.

## What an imported row looks like

`source = csv`, `pending = false`, no merchant, a Plaid category from the mapping below (or none), no category yet. `flow_type` starts as the classifier's default (`expense`; money in on a card is a refund-style expense). Each row has a `dedupe_key` (a SHA-256 hash of the account, date, amount in cents, the description with spacing and case normalized, and a number for identical rows in the file) and belongs to one `import_batches` row (`capitalone-card`, the count imported). Identical purchases on the same day stay separate rows.

## Categories

The importer stores a Plaid category (`PRIMARY > DETAILED`, the form the Plaid sync uses) in `plaid_category`, taken from Capital One's `Category` column by this fixed table. `classify:run` then turns it into a category ("categorized from Plaid"). All the codes are in Plaid's personal finance taxonomy.

| Capital One name              | Plaid category                                                        |
| ----------------------------- | --------------------------------------------------------------------- |
| Dining                        | `FOOD_AND_DRINK > FOOD_AND_DRINK_RESTAURANT`                          |
| Merchandise                   | `GENERAL_MERCHANDISE > GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE` |
| Gas/Automotive                | `TRANSPORTATION > TRANSPORTATION_GAS`                                 |
| Airfare                       | `TRAVEL > TRAVEL_FLIGHTS`                                             |
| Other Travel                  | `TRAVEL > TRAVEL_OTHER_TRAVEL`                                        |
| Car Rental                    | `TRAVEL > TRAVEL_RENTAL_CARS`                                         |
| Health Care                   | `MEDICAL > MEDICAL_OTHER_MEDICAL`                                     |
| Internet                      | `RENT_AND_UTILITIES > RENT_AND_UTILITIES_INTERNET_AND_CABLE`          |
| Entertainment                 | `ENTERTAINMENT > ENTERTAINMENT_OTHER_ENTERTAINMENT`                   |
| Fee/Interest Charge           | `BANK_FEES > BANK_FEES_INTEREST_CHARGE`                               |
| Other Services                | `GENERAL_SERVICES > GENERAL_SERVICES_OTHER_GENERAL_SERVICES`          |
| Payment/Credit, anything else | none                                                                  |

- **Payment/Credit maps to none on purpose.** Capital One uses it for card payments and for merchant refunds. A transfer or loan-payment category would make refunds look like transfers, so those rows stay uncategorized. Card payments are still paired by `classify:run` (see below); add a database rule for any you want categorized.
- **No mapped code is a `TRANSFER_*`, `LOAN_PAYMENTS_*` or `INCOME_*` code** (a test enforces it), so the mapping never changes a row's flow type or transfer pairing.
- Names must match exactly (after trimming). Merchandise maps to the generic "other" code, and Gas/Automotive maps to gas only, so your rules can refine them.
- The category is not part of the dedupe key, so re-importing a file stays a no-op.
- Your database may not have every Plaid category row yet. `classify:run` creates the missing ones (for example `TRAVEL_FLIGHTS`, `TRAVEL_OTHER_TRAVEL`, `TRAVEL_RENTAL_CARS`, `RENT_AND_UTILITIES_INTERNET_AND_CABLE` and `BANK_FEES_INTEREST_CHARGE`), so its counts show categories created.

### Backfilling categories on rows already imported

Rows imported before the mapping existed have no `plaid_category`. Fill them from the same file:

1. Dry run: `npm --prefix be run import:csv -- <file> <account-uuid> --backfill-categories [--cutoff YYYY-MM-DD]`
2. Write: the same with `--apply`.
3. `npm --prefix be run classify:run -- --dry-run`. Check that "categorized from Plaid" is about the number updated (less any rows a rule claims), and that categories created is what you expect.
4. `npm --prefix be run classify:run`.

The backfill never inserts. It looks only at rows of that account with `source = csv` and no `plaid_category`, matches each to a file row by dedupe key, and sets only `plaid_category` (the last-modified time moves, as for any update). It never overwrites an existing value, and it never touches a row's category, flow type, transfer pair, date, amount or description. It runs in one transaction under the same per-account lock as the import, and a second run updates 0. It uses the same checks and cutoff as the import (so `--cutoff` is required when the account has no Plaid rows). It prints counts only: rows read, skipped on or after the cutoff, matched, to update or updated, no mapping, already had a category, and not found in the database.

After `classify:run`, rows with a manual or rule category keep it (a manual category beats a rule, a rule beats Plaid), and flow types and paired payments are unchanged.

## After the import: categories and transfers

`classify:run` recomputes every transaction: it applies your category rules, then the Plaid category, then pairs transfers. A later `sync:all` also classifies, but only for institutions that synced, so run it yourself right after the import (steps 5 and 6 above).

- **Rules** are in the database and win over the Plaid category. Capital One's description text can differ from the Plaid name your rules were written against, so some rules may need another pattern.
- **Card payments** pair with the bank-side outflow when the amounts are exactly opposite, the dates are within 3 days, and the outflow carries a Plaid transfer or loan-payment category. The connected BofA, Chase and Venmo accounts have about a year of Plaid history, so payments from them since April 2026 should have a bank-side row to pair with.
- **A payment stays unpaired** only when it comes from an account that isn't connected, or when the two sides post more than 3 days apart. It then stays a positive expense, which looks like a refund and lowers spending. Add a database rule with `flow_type = transfer` for that payment description, then run `classify:run` again (see "Rules" in `docs/DATABASE.md`).

## Safety

- Output is fixed text and counts only. No description, amount, card number, file path or file content is ever printed, logged or put in an error. The file's date range appears only as the cutoff and per-month counts.
- The card number is only compared, never printed.
- Never commit a bank export. `.gitignore` excludes `*.csv` and `imports/`. Keep the file outside the repo.
- `.claude/settings.json` denies Claude from running `import:csv` and from reading `*.csv` or your Downloads folder.
- Tests use fake data written to a temporary folder and a throwaway local Postgres.
