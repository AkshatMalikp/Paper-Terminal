ALTER TABLE "strategy_deployments" ADD COLUMN "last_run_at" timestamp;--> statement-breakpoint
ALTER TABLE "strategy_deployments" ADD COLUMN "state" jsonb;