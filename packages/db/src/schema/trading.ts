// MVP trading tables from the plan. Money is numeric(18,4); quantities numeric(18,6).
import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";

const money = (name: string) => numeric(name, { precision: 18, scale: 4 });
const qty = (name: string) => numeric(name, { precision: 18, scale: 6 });

export const assetClass = pgEnum("asset_class", ["stock", "etf", "crypto"]);
export const orderSide = pgEnum("order_side", ["buy", "sell"]);
export const orderType = pgEnum("order_type", ["market", "limit"]);
export const timeInForce = pgEnum("time_in_force", ["day", "gtc"]);
export const orderStatus = pgEnum("order_status", ["open", "filled", "cancelled", "rejected"]);

export const paperAccounts = pgTable("paper_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull().default("Main"),
  startingCash: money("starting_cash").notNull().default("100000"),
  cashBalance: money("cash_balance").notNull().default("100000"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const instruments = pgTable("instruments", {
  symbol: text("symbol").primaryKey(),
  assetClass: assetClass("asset_class").notNull(),
  exchange: text("exchange"),
  name: text("name"),
});

export const watchlists = pgTable("watchlists", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
});

export const watchlistItems = pgTable(
  "watchlist_items",
  {
    watchlistId: uuid("watchlist_id")
      .notNull()
      .references(() => watchlists.id, { onDelete: "cascade" }),
    symbol: text("symbol").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.watchlistId, t.symbol] })],
);

export const strategies = pgTable("strategies", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => paperAccounts.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // "sma-crossover", ...
  params: jsonb("params").$type<Record<string, number>>().notNull(),
  symbols: text("symbols").array().notNull(),
  autoTrade: boolean("auto_trade").notNull().default(false),
  maxPositionPct: numeric("max_position_pct", { precision: 5, scale: 2 }).notNull().default("10"),
  dailyLossLimit: money("daily_loss_limit"),
  enabled: boolean("enabled").notNull().default(true),
});

export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => paperAccounts.id, { onDelete: "cascade" }),
  strategyId: uuid("strategy_id").references(() => strategies.id, { onDelete: "set null" }),
  symbol: text("symbol").notNull(),
  side: orderSide("side").notNull(),
  type: orderType("type").notNull(),
  qty: qty("qty").notNull(),
  limitPrice: money("limit_price"),
  timeInForce: timeInForce("time_in_force").notNull().default("day"),
  status: orderStatus("status").notNull().default("open"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const fills = pgTable("fills", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id")
    .notNull()
    .references(() => orders.id, { onDelete: "cascade" }),
  qty: qty("qty").notNull(),
  price: money("price").notNull(),
  fee: money("fee").notNull().default("0"),
  filledAt: timestamp("filled_at").notNull().defaultNow(),
});

// Derived from fills; recomputed on each new fill.
export const positions = pgTable(
  "positions",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => paperAccounts.id, { onDelete: "cascade" }),
    symbol: text("symbol").notNull(),
    qty: qty("qty").notNull(),
    avgCost: money("avg_cost").notNull(),
    realizedPnl: money("realized_pnl").notNull().default("0"),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.symbol] })],
);

export const journalEntries = pgTable("journal_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => paperAccounts.id, { onDelete: "cascade" }),
  orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
  setup: text("setup"),
  tags: text("tags").array(),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const equitySnapshots = pgTable(
  "equity_snapshots",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => paperAccounts.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    equity: money("equity").notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.date] })],
);

export const signals = pgTable("signals", {
  id: uuid("id").primaryKey().defaultRandom(),
  strategyId: uuid("strategy_id")
    .notNull()
    .references(() => strategies.id, { onDelete: "cascade" }),
  symbol: text("symbol").notNull(),
  action: orderSide("action").notNull(),
  barTime: timestamp("bar_time").notNull(),
  orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
});

export const backtests = pgTable("backtests", {
  id: uuid("id").primaryKey().defaultRandom(),
  strategyId: uuid("strategy_id")
    .notNull()
    .references(() => strategies.id, { onDelete: "cascade" }),
  fromDate: date("from_date").notNull(),
  toDate: date("to_date").notNull(),
  totalReturn: numeric("total_return", { precision: 10, scale: 4 }),
  maxDrawdown: numeric("max_drawdown", { precision: 10, scale: 4 }),
  trades: integer("trades"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// ---------- futures (paper) ----------
// Prices need more decimals than stocks (6E ticks are 0.00005).
const fprice = (name: string) => numeric(name, { precision: 18, scale: 6 });

/**
 * One row per contract root (ES, CL, ...). qty is signed: positive long, negative short.
 * P&L is marked to market: settlePrice is the last price the position was settled at,
 * and settled P&L has already moved into the account's cash.
 */
export const futuresPositions = pgTable(
  "futures_positions",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => paperAccounts.id, { onDelete: "cascade" }),
    symbol: text("symbol").notNull(),
    qty: integer("qty").notNull(),
    avgPrice: fprice("avg_price").notNull(),
    settlePrice: fprice("settle_price").notNull(),
    settledOn: date("settled_on").notNull(),
    realizedPnl: money("realized_pnl").notNull().default("0"),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.symbol] })],
);

export const futuresOrders = pgTable("futures_orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => paperAccounts.id, { onDelete: "cascade" }),
  symbol: text("symbol").notNull(),
  side: orderSide("side").notNull(),
  type: orderType("type").notNull(),
  qty: integer("qty").notNull(),
  limitPrice: fprice("limit_price"),
  status: orderStatus("status").notNull().default("open"),
  fillPrice: fprice("fill_price"),
  fee: money("fee").notNull().default("0"),
  realizedPnl: money("realized_pnl"),
  note: text("note"), // e.g. "Margin call liquidation", or the rejection reason
  createdAt: timestamp("created_at").notNull().defaultNow(),
  filledAt: timestamp("filled_at"),
});

// Daily variation-margin cash flows, so the portfolio can show them.
export const futuresSettlements = pgTable("futures_settlements", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => paperAccounts.id, { onDelete: "cascade" }),
  symbol: text("symbol").notNull(),
  qty: integer("qty").notNull(),
  fromPrice: fprice("from_price").notNull(),
  toPrice: fprice("to_price").notNull(),
  amount: money("amount").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
