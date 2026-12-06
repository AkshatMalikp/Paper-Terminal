CREATE TABLE "saved_backtests" (
	"key" text PRIMARY KEY NOT NULL,
	"strategy" text NOT NULL,
	"structure" text,
	"symbols" text NOT NULL,
	"markets" text NOT NULL,
	"capital" numeric(18, 2) NOT NULL,
	"risk_target" numeric(6, 4) NOT NULL,
	"result" jsonb NOT NULL,
	"computed_at" timestamp DEFAULT now() NOT NULL
);
