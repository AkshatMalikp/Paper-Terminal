import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";

export const customStrategies = pgTable("custom_strategies", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  spec: jsonb("spec").$type<Record<string, unknown>>().notNull(),
  lastBacktestSummary: jsonb("last_backtest_summary").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [index("custom_strategies_user_updated_idx").on(table.userId, table.updatedAt)]);

export const customStrategyRuns = pgTable("custom_strategy_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [index("custom_strategy_runs_user_created_idx").on(table.userId, table.createdAt)]);
