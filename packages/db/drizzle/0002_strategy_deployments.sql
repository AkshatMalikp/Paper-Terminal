CREATE TABLE "strategy_deployments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"strategy" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"capital" numeric(18, 4) NOT NULL,
	"risk_target" numeric(6, 4) NOT NULL,
	"instruments" jsonb NOT NULL,
	"backtest" jsonb,
	"last_run_on" date,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"stopped_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "strategy_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deployment_id" uuid NOT NULL,
	"run_on" date NOT NULL,
	"trigger" text NOT NULL,
	"signals" jsonb,
	"orders" jsonb NOT NULL,
	"note" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "strategy_deployments" ADD CONSTRAINT "strategy_deployments_account_id_paper_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."paper_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_runs" ADD CONSTRAINT "strategy_runs_deployment_id_strategy_deployments_id_fk" FOREIGN KEY ("deployment_id") REFERENCES "public"."strategy_deployments"("id") ON DELETE cascade ON UPDATE no action;