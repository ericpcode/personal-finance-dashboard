ALTER TABLE "holdings" ADD COLUMN "security_name" text;--> statement-breakpoint
ALTER TABLE "holdings" ADD COLUMN "security_type" text;--> statement-breakpoint
ALTER TABLE "holdings" ADD COLUMN "price" numeric(24, 8);--> statement-breakpoint
ALTER TABLE "holdings" ADD COLUMN "market_value" numeric(14, 2);