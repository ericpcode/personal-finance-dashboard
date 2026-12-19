/**
 * Drizzle schema. drizzle-kit generates migrations from this file into
 * `be/migrations/`. Never hand-edit an applied migration.
 *
 * MONEY AND SIGN CONVENTION
 * - Money is numeric(14,2), never float. Drizzle returns numeric as a string:
 *   never parseFloat/Number() it; do math in integer cents or with a decimal
 *   library.
 * - Positive = money in, negative = money out, from the account owner's view.
 *   Plaid reports the opposite (positive = money out), so the Plaid importer
 *   flips the sign. A credit card purchase is negative; a card payment
 *   received is positive. Balances follow the same rule: money owed on a
 *   credit card is a negative balance.
 *
 * FLOW RULES (every transaction has a flow_type; implemented later in
 * imports/ and finance/, not here)
 * - income: direct deposits and other real earnings (positive amounts).
 * - expense: spending. Refunds are positive expenses that net against
 *   spending. Incoming Zelle defaults to a refund (positive expense) unless a
 *   category rule sets flow_type = income.
 * - transfer: money moving between the owner's own accounts (card payments,
 *   moves between bank, Venmo, and brokerage accounts). Both legs get
 *   flow_type = transfer and share one transfer_pair_id. Matching rule: equal
 *   and opposite amounts, in different owned accounts, within about 3 days.
 * - Zelle to other people is an expense, not a transfer.
 * - Spending and income totals always exclude transfers.
 *
 * CATEGORY RULES (category_rules table)
 * - Active rules run in ascending priority; the first match wins.
 * - A rule matches when match_field (description or merchant) matches
 *   pattern by match_type (contains, equals, or regex), and, when set, the
 *   account_id matches and min_amount <= amount <= max_amount. Amount bounds
 *   compare against the signed amount, so spending bounds are negative.
 * - A match sets category_id, category_source = rule, and flow_type when the
 *   rule has a flow_type override.
 * - category_source = manual is never overwritten by rules or re-syncs.
 * - Patterns are real payee data: they live in the database only, never in
 *   code, tests, seed data, or docs. Examples use fake names like
 *   "ACME LANDLORD".
 */
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  smallint,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core'

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const institutionSource = pgEnum('institution_source', [
  'plaid',
  'manual',
])

export const accountType = pgEnum('account_type', [
  'checking',
  'savings',
  'credit',
  'loan',
  'brokerage',
  'retirement',
  'crypto',
  // An investment that is neither liquid nor retirement: HSA, 529, annuities,
  // and any subtype we do not recognise (src/plaid/mapping.ts).
  'investment_other',
  'other',
])

/** Where an imported row came from. Shared by transactions and trades. */
export const recordSource = pgEnum('record_source', ['plaid', 'csv'])

export const categorySource = pgEnum('category_source', [
  'plaid',
  'rule',
  'manual',
])

export const flowType = pgEnum('flow_type', ['income', 'expense', 'transfer'])

export const ruleMatchField = pgEnum('rule_match_field', [
  'description',
  'merchant',
])

export const ruleMatchType = pgEnum('rule_match_type', [
  'contains',
  'equals',
  'regex',
])

export const tradeType = pgEnum('trade_type', [
  'buy',
  'sell',
  'dividend',
  'interest',
  'fee',
  'transfer',
  'reinvest',
  'other',
])

export const importBatchStatus = pgEnum('import_batch_status', [
  'pending',
  'complete',
  'rolled_back',
])

export const plaidItemStatus = pgEnum('plaid_item_status', [
  'active',
  'login_required',
  'error',
  'disconnected',
])

// ---------------------------------------------------------------------------
// Shared column helpers
// ---------------------------------------------------------------------------

const id = () => uuid('id').primaryKey().defaultRandom()

/** Money: numeric(14,2), returned by Drizzle as a string. */
const money = (name: string) => numeric(name, { precision: 14, scale: 2 })

/** Share quantities and per-unit prices can be fractional beyond cents. */
const decimal8 = (name: string) => numeric(name, { precision: 24, scale: 8 })

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  // $onUpdate covers updates made through Drizzle, not raw SQL.
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

export const institutions = pgTable('institutions', {
  id: id(),
  name: text('name').notNull(),
  source: institutionSource('source').notNull(),
  ...timestamps,
})

export const accounts = pgTable(
  'accounts',
  {
    id: id(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    /** The bank-provided name. The Plaid sync owns this and overwrites it. */
    name: text('name').notNull(),
    /**
     * A name the owner chose, for accounts the bank names vaguely. Set by hand
     * in SQL (docs/DATABASE.md). The sync NEVER writes or clears it: it is not
     * in the sync's insert or update column lists. When set it is the display
     * name everywhere (see db/queries/accountName.ts). Null means "use name".
     */
    nickname: text('nickname'),
    /**
     * Day of the month (1-31) a credit card payment is due, entered by the
     * owner with `npm run account:due-day`. Null means not set. The sync NEVER
     * writes or clears it. 29 to 31 are clamped to short months when the next
     * due date is worked out (finance/dueDate.ts).
     */
    paymentDueDay: smallint('payment_due_day'),
    type: accountType('type').notNull(),
    /** Last four digits only. Never store a full account number. */
    last4: varchar('last4', { length: 4 }),
    /**
     * Plaid's account_id, set only for accounts synced through Plaid. Manual
     * and CSV-only accounts leave it null. Unique; Postgres treats nulls as
     * distinct, so any number of accounts can leave it null. Not enforced by
     * a check: "only under a plaid institution" needs the institutions table,
     * and a check constraint can only see its own row.
     */
    plaidAccountId: text('plaid_account_id').unique(),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps,
  },
  (t) => [
    index('accounts_institution_id_idx').on(t.institutionId),
    check('accounts_last4_format', sql`${t.last4} ~ '^[0-9]{4}$'`),
    // Null, or text with a visible character (spaces, tabs, and newlines alone
    // would hide the bank name), at most 60 characters.
    check(
      'accounts_nickname_valid',
      sql`${t.nickname} is null or (${t.nickname} ~ '[^[:space:]]' and char_length(${t.nickname}) <= 60)`,
    ),
    check(
      'accounts_payment_due_day_valid',
      sql`${t.paymentDueDay} is null or ${t.paymentDueDay} between 1 and 31`,
    ),
  ],
)

export const categories = pgTable(
  'categories',
  {
    id: id(),
    name: text('name').notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => categories.id, {
      onDelete: 'restrict',
    }),
    ...timestamps,
  },
  (t) => [
    // One name per parent; top-level categories (null parent) are unique too.
    unique('categories_parent_id_name_unique')
      .on(t.parentId, t.name)
      .nullsNotDistinct(),
  ],
)

export const importBatches = pgTable(
  'import_batches',
  {
    id: id(),
    sourceName: text('source_name').notNull(),
    importedAt: timestamp('imported_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    rowCount: integer('row_count').notNull().default(0),
    status: importBatchStatus('status').notNull().default('pending'),
    ...timestamps,
  },
  (t) => [
    check('import_batches_row_count_nonnegative', sql`${t.rowCount} >= 0`),
  ],
)

export const transactions = pgTable(
  'transactions',
  {
    id: id(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    date: date('date').notNull(),
    /** Signed: positive = money in, negative = money out. */
    amount: money('amount').notNull(),
    description: text('description').notNull(),
    merchant: text('merchant'),
    plaidCategory: text('plaid_category'),
    categoryId: uuid('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    categorySource: categorySource('category_source'),
    pending: boolean('pending').notNull().default(false),
    source: recordSource('source').notNull(),
    /** Plaid transaction ID. */
    externalId: text('external_id'),
    /** CSV rows: date + amount + normalized description. */
    dedupeKey: text('dedupe_key'),
    flowType: flowType('flow_type').notNull(),
    /** Shared by both legs of a transfer. Not a foreign key. */
    transferPairId: uuid('transfer_pair_id'),
    importBatchId: uuid('import_batch_id').references(() => importBatches.id, {
      onDelete: 'restrict',
    }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('transactions_account_id_external_id_unique')
      .on(t.accountId, t.externalId)
      .where(sql`${t.externalId} is not null`),
    index('transactions_account_id_date_idx').on(t.accountId, t.date),
    index('transactions_dedupe_key_idx').on(t.dedupeKey),
    // A CSV import can never insert the same row twice for an account. Partial
    // on source = 'csv', so existing Plaid rows (null dedupe key) never matter.
    uniqueIndex('transactions_account_id_dedupe_key_csv_unique')
      .on(t.accountId, t.dedupeKey)
      .where(sql`${t.source} = 'csv'`),
    index('transactions_transfer_pair_id_idx').on(t.transferPairId),
    check(
      'transactions_category_source_matches_category',
      sql`(${t.categoryId} is null) = (${t.categorySource} is null)`,
    ),
    check(
      'transactions_transfer_pair_only_on_transfers',
      sql`${t.transferPairId} is null or ${t.flowType} = 'transfer'`,
    ),
    check(
      'transactions_source_has_key',
      sql`(${t.source} <> 'plaid' or ${t.externalId} is not null) and (${t.source} <> 'csv' or ${t.dedupeKey} is not null)`,
    ),
  ],
)

export const categoryRules = pgTable(
  'category_rules',
  {
    id: id(),
    /** Lower runs first. */
    priority: integer('priority').notNull(),
    matchField: ruleMatchField('match_field').notNull(),
    matchType: ruleMatchType('match_type').notNull(),
    pattern: text('pattern').notNull(),
    accountId: uuid('account_id').references(() => accounts.id, {
      onDelete: 'cascade',
    }),
    /** Signed bounds, compared against the signed transaction amount. */
    minAmount: money('min_amount'),
    maxAmount: money('max_amount'),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    flowType: flowType('flow_type'),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps,
  },
  (t) => [
    index('category_rules_priority_idx').on(t.priority),
    check(
      'category_rules_amount_range',
      sql`${t.minAmount} is null or ${t.maxAmount} is null or ${t.minAmount} <= ${t.maxAmount}`,
    ),
  ],
)

export const holdings = pgTable(
  'holdings',
  {
    id: id(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    symbol: text('symbol').notNull(),
    quantity: decimal8('quantity').notNull(),
    /** Total cost basis for the position, when the source provides it. */
    costBasis: money('cost_basis'),
    /** Display name of the security, when the source provides it. */
    securityName: text('security_name'),
    /** Plaid's security type (equity, etf, cryptocurrency, cash, ...). */
    securityType: text('security_type'),
    /** Per-unit price as reported by the institution; can be fractional. */
    price: decimal8('price'),
    /** Total market value of the position as reported by the institution. */
    marketValue: money('market_value'),
    /**
     * When `price` was current, if the institution says (Plaid's
     * institution_price_datetime; placeholder midnight-UTC times are dropped).
     * Null for most securities and for rows written before this column.
     */
    priceDatetime: timestamp('price_datetime', { withTimezone: true }),
    asOf: date('as_of').notNull(),
    ...timestamps,
  },
  (t) => [
    unique('holdings_account_id_symbol_as_of_unique').on(
      t.accountId,
      t.symbol,
      t.asOf,
    ),
  ],
)

export const trades = pgTable(
  'trades',
  {
    id: id(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    date: date('date').notNull(),
    type: tradeType('type').notNull(),
    /** Null for cash-only rows such as account fees or interest. */
    symbol: text('symbol'),
    quantity: decimal8('quantity'),
    /** Per-unit price; can be fractional beyond cents. */
    price: decimal8('price'),
    /** Signed cash effect on the account, fees included. */
    amount: money('amount').notNull(),
    /** Non-negative fee amount, already included in `amount`. */
    fees: money('fees').notNull().default('0'),
    source: recordSource('source').notNull(),
    externalId: text('external_id'),
    dedupeKey: text('dedupe_key'),
    importBatchId: uuid('import_batch_id').references(() => importBatches.id, {
      onDelete: 'restrict',
    }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('trades_account_id_external_id_unique')
      .on(t.accountId, t.externalId)
      .where(sql`${t.externalId} is not null`),
    index('trades_account_id_date_idx').on(t.accountId, t.date),
    index('trades_dedupe_key_idx').on(t.dedupeKey),
    check('trades_fees_nonnegative', sql`${t.fees} >= 0`),
    check(
      'trades_source_has_key',
      sql`(${t.source} <> 'plaid' or ${t.externalId} is not null) and (${t.source} <> 'csv' or ${t.dedupeKey} is not null)`,
    ),
  ],
)

export const balanceSnapshots = pgTable(
  'balance_snapshots',
  {
    id: id(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    date: date('date').notNull(),
    /** Signed: money owed (for example on a credit card) is negative. */
    balance: money('balance').notNull(),
    ...timestamps,
  },
  (t) => [
    unique('balance_snapshots_account_id_date_unique').on(t.accountId, t.date),
  ],
)

/**
 * Plaid connection secrets. Nothing references this table, and the chat
 * query functions in db/queries/ must never read it. The access token is
 * stored encrypted (encryption lives in security/, added later).
 */
export const plaidItems = pgTable(
  'plaid_items',
  {
    id: id(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    /** Plaid's item_id for this connection. */
    plaidItemId: text('plaid_item_id').notNull().unique(),
    accessTokenEncrypted: text('access_token_encrypted').notNull(),
    syncCursor: text('sync_cursor'),
    status: plaidItemStatus('status').notNull().default('active'),
    ...timestamps,
  },
  (t) => [index('plaid_items_institution_id_idx').on(t.institutionId)],
)

/**
 * When each scheduled job last ran and last succeeded, so a staleness check
 * can notice a job that has stopped working (alerts:check-stale). One row per
 * job, holding timestamps and an exit code only: no names, counts, or data.
 * `created_at` is the job's first recorded attempt. Written best-effort by
 * sync:all, which never fails because of it. Nothing references this table
 * and the chat query functions must never read it.
 */
export const jobRuns = pgTable(
  'job_runs',
  {
    /** The job's fixed name, for example sync_all. */
    job: text('job').primaryKey(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastAttemptAt: timestamp('last_attempt_at', {
      withTimezone: true,
    }).notNull(),
    /** Set only when a run succeeded (for sync:all, exit 0 or 1). */
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    lastExitCode: integer('last_exit_code'),
  },
  (t) => [
    check('job_runs_job_valid', sql`${t.job} ~ '^[a-z][a-z_]{0,39}$'`),
    check(
      'job_runs_exit_code_valid',
      sql`${t.lastExitCode} is null or ${t.lastExitCode} between 0 and 255`,
    ),
  ],
)

/**
 * Small key/value settings the jobs read. Today one key:
 * jobs_active_runner, "local" or "container", says which place may run the
 * scheduled jobs (see jobs/runnerGuard.ts). No row means "local". Only fixed
 * words are stored; nothing here is data about money, and the chat query
 * functions must never read it.
 */
export const appSettings = pgTable(
  'app_settings',
  {
    key: text('key').primaryKey(),
    value: text('value').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check('app_settings_key_valid', sql`${t.key} ~ '^[a-z][a-z_]{0,39}$'`),
    check(
      'app_settings_runner_valid',
      sql`${t.key} <> 'jobs_active_runner' or ${t.value} in ('local', 'container')`,
    ),
  ],
)
