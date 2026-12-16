ALTER TABLE "accounts" ADD COLUMN "plaid_account_id" text;--> statement-breakpoint
ALTER TABLE "plaid_items" ADD COLUMN "plaid_item_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_plaid_account_id_unique" UNIQUE("plaid_account_id");--> statement-breakpoint
ALTER TABLE "plaid_items" ADD CONSTRAINT "plaid_items_plaid_item_id_unique" UNIQUE("plaid_item_id");