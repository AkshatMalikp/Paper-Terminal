// Systematic futures strategies deployed into a paper account (e.g. Carver Strategy 8).
// The strategy logic runs in Python (../../strategies); these tables record what the user
// deployed and every daily rebalance the app executed for it.
import { date, jsonb, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { paperAccounts } from "./trading";

export interface DeployedInstrument {
  symbol: string; // contract traded on the platform, e.g. MES (for calendar spreads: the root, e.g. CL)
  data: string; // research data series used for the backtest, e.g. ES
}

export const strategyDeployments = pgTable("strategy_deployments", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => paperAccounts.id, { onDelete: "cascade" }),
  strategy: text("strategy").notNull(), // carver_s8 | carver_s27 | carver_s30
  status: text("status").notNull().default("active"), // active | stopped
  capital: numeric("capital", { precision: 18, scale: 4 }).notNull(),
  riskTarget: numeric("risk_target", { precision: 6, scale: 4 }).notNull(),
  instruments: jsonb("instruments").$type<DeployedInstrument[]>().notNull(),
  backtest: jsonb("backtest").$type<Record<string, unknown>>(), // headline stats at deploy time
  lastRunOn: date("last_run_on"), // New York trading date of the last rebalance
  lastRunAt: timestamp("last_run_at"), // intraday strategies (carver_s27) run every few minutes
  state: jsonb("state").$type<Record<string, unknown>>(), // strategy memory, e.g. the calendar-spread legs held
  createdAt: timestamp("created_at").notNull().defaultNow(),
  stoppedAt: timestamp("stopped_at"),
});

export const strategyRuns = pgTable("strategy_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  deploymentId: uuid("deployment_id")
    .notNull()
    .references(() => strategyDeployments.id, { onDelete: "cascade" }),
  runOn: date("run_on").notNull(),
  trigger: text("trigger").notNull(), // deploy | daily | intraday | manual | stop
  signals: jsonb("signals").$type<Record<string, unknown>>(), // Python output: forecasts, targets, IDM
  orders: jsonb("orders").$type<{ symbol: string; side: string; qty: number; ok: boolean; message: string; type?: string; limitPrice?: number }[]>().notNull(),
  note: text("note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Backtest results computed on the owner's machine from licensed research data and uploaded, so the
// hosted site can show them without the data itself (see apps/web/scripts/saved-backtests.ts).
// Only derived results are stored here: statistics, equity curves, yearly returns. Never prices.
export const savedBacktests = pgTable("saved_backtests", {
  key: text("key").primaryKey(), // strategy|structure|capital|risk|symbols
  strategy: text("strategy").notNull(),
  structure: text("structure"),
  symbols: text("symbols").notNull(), // contracts, sorted, comma-separated
  markets: text("markets").notNull(), // market keys, sorted, comma-separated
  capital: numeric("capital", { precision: 18, scale: 2 }).notNull(),
  riskTarget: numeric("risk_target", { precision: 6, scale: 4 }).notNull(),
  result: jsonb("result").$type<Record<string, unknown>>().notNull(),
  computedAt: timestamp("computed_at").notNull().defaultNow(),
});
