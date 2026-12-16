CREATE TABLE "app_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_settings_key_valid" CHECK ("app_settings"."key" ~ '^[a-z][a-z_]{0,39}$'),
	CONSTRAINT "app_settings_runner_valid" CHECK ("app_settings"."key" <> 'jobs_active_runner' or "app_settings"."value" in ('local', 'container'))
);
