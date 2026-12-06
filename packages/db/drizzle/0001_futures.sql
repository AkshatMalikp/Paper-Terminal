CREATE TABLE "futures_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"symbol" text NOT NULL,
	"side" "order_side" NOT NULL,
	"type" "order_type" NOT NULL,
	"qty" integer NOT NULL,
	"limit_price" numeric(18, 6),
	"status" "order_status" DEFAULT 'open' NOT NULL,
	"fill_price" numeric(18, 6),
	"fee" numeric(18, 4) DEFAULT '0' NOT NULL,
	"realized_pnl" numeric(18, 4),
	"note" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"filled_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "futures_positions" (
	"account_id" uuid NOT NULL,
	"symbol" text NOT NULL,
	"qty" integer NOT NULL,
	"avg_price" numeric(18, 6) NOT NULL,
	"settle_price" numeric(18, 6) NOT NULL,
	"settled_on" date NOT NULL,
	"realized_pnl" numeric(18, 4) DEFAULT '0' NOT NULL,
	CONSTRAINT "futures_positions_account_id_symbol_pk" PRIMARY KEY("account_id","symbol")
);
--> statement-breakpoint
CREATE TABLE "futures_settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"symbol" text NOT NULL,
	"qty" integer NOT NULL,
	"from_price" numeric(18, 6) NOT NULL,
	"to_price" numeric(18, 6) NOT NULL,
	"amount" numeric(18, 4) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "futures_orders" ADD CONSTRAINT "futures_orders_account_id_paper_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."paper_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "futures_positions" ADD CONSTRAINT "futures_positions_account_id_paper_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."paper_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "futures_settlements" ADD CONSTRAINT "futures_settlements_account_id_paper_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."paper_accounts"("id") ON DELETE cascade ON UPDATE no action;