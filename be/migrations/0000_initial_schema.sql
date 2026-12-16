CREATE TYPE "public"."account_type" AS ENUM('checking', 'savings', 'credit', 'brokerage', 'retirement', 'crypto', 'other');--> statement-breakpoint
CREATE TYPE "public"."category_source" AS ENUM('plaid', 'rule', 'manual');--> statement-breakpoint
CREATE TYPE "public"."flow_type" AS ENUM('income', 'expense', 'transfer');--> statement-breakpoint
CREATE TYPE "public"."import_batch_status" AS ENUM('pending', 'complete', 'rolled_back');--> statement-breakpoint
CREATE TYPE "public"."institution_source" AS ENUM('plaid', 'manual');--> statement-breakpoint
CREATE TYPE "public"."plaid_item_status" AS ENUM('active', 'login_required', 'error', 'disconnected');--> statement-breakpoint
CREATE TYPE "public"."record_source" AS ENUM('plaid', 'csv');--> statement-breakpoint
CREATE TYPE "public"."rule_match_field" AS ENUM('description', 'merchant');--> statement-breakpoint
CREATE TYPE "public"."rule_match_type" AS ENUM('contains', 'equals', 'regex');--> statement-breakpoint
CREATE TYPE "public"."trade_type" AS ENUM('buy', 'sell', 'dividend', 'interest', 'fee', 'transfer', 'reinvest', 'other');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" "account_type" NOT NULL,
	"last4" varchar(4),
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_last4_format" CHECK ("accounts"."last4" ~ '^[0-9]{4}$')
);
--> statement-breakpoint
CREATE TABLE "balance_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"date" date NOT NULL,
	"balance" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "balance_snapshots_account_id_date_unique" UNIQUE("account_id","date")
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"parent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_parent_id_name_unique" UNIQUE NULLS NOT DISTINCT("parent_id","name")
);
--> statement-breakpoint
CREATE TABLE "category_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"priority" integer NOT NULL,
	"match_field" "rule_match_field" NOT NULL,
	"match_type" "rule_match_type" NOT NULL,
	"pattern" text NOT NULL,
	"account_id" uuid,
	"min_amount" numeric(14, 2),
	"max_amount" numeric(14, 2),
	"category_id" uuid NOT NULL,
	"flow_type" "flow_type",
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "category_rules_amount_range" CHECK ("category_rules"."min_amount" is null or "category_rules"."max_amount" is null or "category_rules"."min_amount" <= "category_rules"."max_amount")
);
--> statement-breakpoint
CREATE TABLE "holdings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"symbol" text NOT NULL,
	"quantity" numeric(24, 8) NOT NULL,
	"cost_basis" numeric(14, 2),
	"as_of" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "holdings_account_id_symbol_as_of_unique" UNIQUE("account_id","symbol","as_of")
);
--> statement-breakpoint
CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_name" text NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"status" "import_batch_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_batches_row_count_nonnegative" CHECK ("import_batches"."row_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "institutions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"source" "institution_source" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plaid_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"access_token_encrypted" text NOT NULL,
	"sync_cursor" text,
	"status" "plaid_item_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"date" date NOT NULL,
	"type" "trade_type" NOT NULL,
	"symbol" text,
	"quantity" numeric(24, 8),
	"price" numeric(24, 8),
	"amount" numeric(14, 2) NOT NULL,
	"fees" numeric(14, 2) DEFAULT '0' NOT NULL,
	"source" "record_source" NOT NULL,
	"external_id" text,
	"dedupe_key" text,
	"import_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trades_fees_nonnegative" CHECK ("trades"."fees" >= 0),
	CONSTRAINT "trades_source_has_key" CHECK (("trades"."source" <> 'plaid' or "trades"."external_id" is not null) and ("trades"."source" <> 'csv' or "trades"."dedupe_key" is not null))
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"date" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"description" text NOT NULL,
	"merchant" text,
	"plaid_category" text,
	"category_id" uuid,
	"category_source" "category_source",
	"pending" boolean DEFAULT false NOT NULL,
	"source" "record_source" NOT NULL,
	"external_id" text,
	"dedupe_key" text,
	"flow_type" "flow_type" NOT NULL,
	"transfer_pair_id" uuid,
	"import_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transactions_category_source_matches_category" CHECK (("transactions"."category_id" is null) = ("transactions"."category_source" is null)),
	CONSTRAINT "transactions_transfer_pair_only_on_transfers" CHECK ("transactions"."transfer_pair_id" is null or "transactions"."flow_type" = 'transfer'),
	CONSTRAINT "transactions_source_has_key" CHECK (("transactions"."source" <> 'plaid' or "transactions"."external_id" is not null) and ("transactions"."source" <> 'csv' or "transactions"."dedupe_key" is not null))
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_snapshots" ADD CONSTRAINT "balance_snapshots_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_categories_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_rules" ADD CONSTRAINT "category_rules_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_rules" ADD CONSTRAINT "category_rules_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holdings" ADD CONSTRAINT "holdings_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plaid_items" ADD CONSTRAINT "plaid_items_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_import_batch_id_import_batches_id_fk" FOREIGN KEY ("import_batch_id") REFERENCES "public"."import_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_import_batch_id_import_batches_id_fk" FOREIGN KEY ("import_batch_id") REFERENCES "public"."import_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_institution_id_idx" ON "accounts" USING btree ("institution_id");--> statement-breakpoint
CREATE INDEX "category_rules_priority_idx" ON "category_rules" USING btree ("priority");--> statement-breakpoint
CREATE INDEX "plaid_items_institution_id_idx" ON "plaid_items" USING btree ("institution_id");--> statement-breakpoint
CREATE UNIQUE INDEX "trades_account_id_external_id_unique" ON "trades" USING btree ("account_id","external_id") WHERE "trades"."external_id" is not null;--> statement-breakpoint
CREATE INDEX "trades_account_id_date_idx" ON "trades" USING btree ("account_id","date");--> statement-breakpoint
CREATE INDEX "trades_dedupe_key_idx" ON "trades" USING btree ("dedupe_key");--> statement-breakpoint
CREATE UNIQUE INDEX "transactions_account_id_external_id_unique" ON "transactions" USING btree ("account_id","external_id") WHERE "transactions"."external_id" is not null;--> statement-breakpoint
CREATE INDEX "transactions_account_id_date_idx" ON "transactions" USING btree ("account_id","date");--> statement-breakpoint
CREATE INDEX "transactions_dedupe_key_idx" ON "transactions" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "transactions_transfer_pair_id_idx" ON "transactions" USING btree ("transfer_pair_id");