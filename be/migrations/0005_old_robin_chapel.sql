CREATE TABLE "job_runs" (
	"job" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_attempt_at" timestamp with time zone NOT NULL,
	"last_success_at" timestamp with time zone,
	"last_exit_code" integer,
	CONSTRAINT "job_runs_job_valid" CHECK ("job_runs"."job" ~ '^[a-z][a-z_]{0,39}$'),
	CONSTRAINT "job_runs_exit_code_valid" CHECK ("job_runs"."last_exit_code" is null or "job_runs"."last_exit_code" between 0 and 255)
);
