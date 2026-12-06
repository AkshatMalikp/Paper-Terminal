// Deploys Python strategies into the paper futures account and keeps them trading.
//
// Flow: the Python engine (strategies/carver) returns target positions or orders; this file turns
// them into paper orders through the normal futures engine, so margin checks, fees and slippage
// are exactly those of manual trades. Each strategy manages the contracts it holds: manual trades
// in those contracts are resized back to the target at the next run.
//
// Several strategies can run at once (one deployment per strategy), as long as they don't trade
// the same contract and their capital adds up to no more than the account's net liquidation value.
//   carver_s8   trend following, daily, continuous front-month contracts
//   carver_s30  calendar spreads, daily, individual expiries (e.g. CLG27 / CLQ27)
//   carver_s27  fast mean reversion, every few minutes while the page is open, limit orders
import { schema } from "@paper/db";
import { and, desc, eq, inArray, isNull, like, lt, or, sql } from "drizzle-orm";
import { db } from "../db";
import { getContract } from "../futures/contracts";
import { getDailyCloses } from "../futures/data";
import { getFuturesAccount, placeFuturesOrder, tradingDate } from "../futures/engine";
import { getOrCreateAccount } from "../trading";
import { runStrategyEngine } from "./python";
import { type BacktestParams, basePayload, savedKey, type ValidParams, validateParams } from "./backtest-params";
import { getStrategy, marketForContract, STRATEGIES, type StrategyDef, type StrategyId } from "./universe";

export type { BacktestParams } from "./backtest-params";

const { strategyDeployments, strategyRuns, futuresPositions, futuresOrders, savedBacktests } = schema;


export interface PortfolioStats {
  start: string;
  end: string;
  years: number | null;
  annual_return_pct: number | null;
  annual_vol_pct: number | null;
  sharpe: number | null;
  gross_sharpe: number | null;
  annual_costs_pct: number | null;
  max_drawdown_pct: number | null;
  avg_drawdown_pct: number | null;
  monthly_skew: number | null;
  worst_month_pct: number | null;
  best_month_pct: number | null;
  pct_months_positive: number | null;
  avg_idm: number | null;
}

/** Daily strategies (8 and 30). For 30, positions are spread units. */
export interface InstrumentStats {
  instrument: string;
  start: string;
  end: string;
  net_pnl_usd: number;
  annual_return_pct: number;
  sharpe: number | null;
  costs_usd: number;
  trades_per_year: number;
  turnover_round_trips_per_year: number | null;
  avg_abs_position: number;
  avg_abs_forecast: number;
  pct_time_long: number;
  pct_time_short: number;
}

/** Hourly strategy 27. */
export interface HourlyInstrumentStats {
  instrument: string;
  source: string;
  start: string;
  end: string;
  hours: number;
  net_pnl_usd: number;
  gross_pnl_usd: number;
  sharpe: number | null;
  annual_return_pct: number;
  fills: number;
  limit_fills: number;
  market_fills: number;
  commission_usd: number;
  slippage_usd: number;
  avg_abs_position: number;
  pct_time_flat: number;
  pct_time_long: number;
  pct_time_short: number;
  avg_position_at_forecast_10: number;
}

export interface BacktestResult {
  strategy?: StrategyId;
  source?: string;
  portfolio: PortfolioStats;
  portfolio_all_live: PortfolioStats | null;
  instruments: (InstrumentStats | HourlyInstrumentStats)[];
  yearly: { year: number; return_pct: number }[];
  equity_curve: { date: string; equity: number; drawdown_pct: number }[];
  data_end: Record<string, string>;
  params: { capital: number; risk_target: number };
  warnings?: string[];
  costs_note?: string;
  legs_at_data_end?: Record<string, string>;
  /** Present when the result was read from the saved results (hosted site) rather than computed now. */
  saved?: { exact: boolean; capital: number; risk_target: number; symbols: string; structure: string | null; computed_at: string };
}

// ---------- signal shapes returned by Python ----------

export interface SignalRow {
  symbol: string;
  current: number;
  ready: boolean;
  target: number;
  trade: number;
  date?: string;
  price?: number;
  forecast?: number;
  vol_pct?: number;
  optimal?: number;
  lower?: number;
  upper?: number;
  reason?: string;
  bars: number;
}

export interface SignalResult {
  idm: number;
  weight: number;
  instruments: SignalRow[];
}

export interface Signal27Row {
  symbol: string;
  current: number;
  ready: boolean;
  reason?: string;
  held_contract?: string;
  price?: number;
  trade_price?: number;
  as_of?: string;
  settled?: string;
  equilibrium?: number;
  sigma_p?: number;
  vol_pct?: number;
  vol_mult?: number;
  trend?: number;
  forecast?: number;
  optimal?: number;
  target: number;
  avg_position?: number;
  action?: "market" | "limits" | "hold";
  market_target?: number | null;
  buy_limit?: number | null;
  sell_limit?: number | null;
}

export interface Signal27Result {
  idm: number;
  weight: number;
  instruments: Signal27Row[];
}

export interface SpreadLeg {
  symbol: string;
  yahoo: string;
  weight: number;
  expiry: string;
  last_trade: string;
  price: number;
}

export interface Signal30Row {
  symbol: string;
  ready: boolean;
  reason?: string;
  legs?: SpreadLeg[];
  data?: { wrds_end: string; yahoo_days: number; last_settlement: string | null };
  current_units?: number;
  target_units?: number;
  held?: Record<string, number>;
  targets: Record<string, number>;
  roll?: boolean;
  date?: string;
  forecast?: number;
  trend?: number;
  carry?: number;
  synthetic_price?: number;
  vol_price_units?: number;
  optimal?: number;
  lower?: number;
  upper?: number;
}

export interface Signal30Result {
  structure: string;
  idm: number;
  weight: number;
  instruments: Signal30Row[];
}

export type AnySignals = SignalResult | Signal27Result | Signal30Result;

type OrderRecord = { symbol: string; side: string; qty: number; ok: boolean; message: string; type?: string; limitPrice?: number };
type Deployment = typeof strategyDeployments.$inferSelect;
interface S30State {
  legs?: Record<string, string[]>; // root -> expiry symbols held
}

const n = (v: string | number | null | undefined) => (v == null ? 0 : Number(v));
const INTRADAY_EVERY_MS = 5 * 60 * 1000;

// ---------- backtest ----------

const backtestCache = new Map<string, { at: number; result: BacktestResult }>();
const BACKTEST_TTL = 6 * 60 * 60 * 1000;

export async function runBacktest(p: BacktestParams): Promise<{ ok: true; result: BacktestResult } | { ok: false; message: string }> {
  const v = validateParams(p);
  if (!v.ok) return v;
  if (process.env.BACKTEST_SOURCE === "saved") return savedBacktest(v);
  const payload = basePayload(v);
  const key = JSON.stringify([v.def.id, payload]);
  const hit = backtestCache.get(key);
  if (hit && Date.now() - hit.at < BACKTEST_TTL) return { ok: true, result: hit.result };
  try {
    const result = await runStrategyEngine<BacktestResult>(v.def.commands.backtest, payload, 180_000);
    backtestCache.set(key, { at: Date.now(), result });
    return { ok: true, result };
  } catch (e) {
    console.error("[strategies] backtest failed", e);
    return { ok: false, message: `Backtest failed: ${(e as Error).message}` };
  }
}

/**
 * Hosted site: the research data isn't there, so backtests come from results computed on the
 * owner's machine. Exact settings if saved, otherwise the closest saved run with the same markets
 * (nearest capital and risk), labelled as such.
 */
async function savedBacktest(v: ValidParams): Promise<{ ok: true; result: BacktestResult } | { ok: false; message: string }> {
  const k = savedKey(v);
  const sameMarkets = and(
    eq(savedBacktests.strategy, v.def.id),
    v.structure ? eq(savedBacktests.structure, v.structure) : isNull(savedBacktests.structure),
    eq(savedBacktests.markets, k.markets),
  );
  const closeness = sql`abs(ln(${savedBacktests.capital}::float8 / ${v.capital})) + 4 * abs(${savedBacktests.riskTarget}::float8 - ${v.riskTarget})
    + case when ${savedBacktests.symbols} = ${k.symbols} then 0 else 0.5 end`;
  const [row] = await db
    .select()
    .from(savedBacktests)
    .where(or(eq(savedBacktests.key, k.key), sameMarkets))
    .orderBy(sql`case when ${savedBacktests.key} = ${k.key} then 0 else 1 end`, closeness)
    .limit(1);
  if (!row) return { ok: false, message: "No saved backtest for these markets yet. Backtests on this site come from results computed on research data offline." };
  const result = row.result as unknown as BacktestResult;
  return {
    ok: true,
    result: {
      ...result,
      saved: {
        exact: row.key === k.key,
        capital: n(row.capital),
        risk_target: n(row.riskTarget),
        symbols: row.symbols,
        structure: row.structure,
        computed_at: row.computedAt.toISOString(),
      },
    },
  };
}

// ---------- deployments ----------

export async function getActiveDeployments(accountId: string) {
  return db
    .select()
    .from(strategyDeployments)
    .where(and(eq(strategyDeployments.accountId, accountId), eq(strategyDeployments.status, "active")))
    .orderBy(desc(strategyDeployments.createdAt));
}

async function currentPositions(accountId: string): Promise<Record<string, number>> {
  const rows = await db.select().from(futuresPositions).where(eq(futuresPositions.accountId, accountId));
  return Object.fromEntries(rows.filter((r) => r.qty !== 0).map((r) => [r.symbol, r.qty]));
}

const orderTag = (dep: Deployment) => `${getStrategy(dep.strategy)?.short ?? dep.strategy} [${dep.id}]`;

/** Contracts a deployment trades now. For calendar spreads: every expiry of its roots held in the account. */
function deploymentSymbols(dep: Deployment, positions: Record<string, number>): string[] {
  if (dep.strategy !== "carver_s30") return dep.instruments.map((i) => i.symbol);
  const roots = new Set(dep.instruments.map((i) => i.symbol));
  return Object.keys(positions).filter((s) => {
    const c = getContract(s);
    return c?.root !== undefined && roots.has(c.root);
  });
}

async function cancelStrategyOrders(accountId: string, dep: Deployment) {
  return db
    .update(futuresOrders)
    .set({ status: "cancelled" })
    .where(and(eq(futuresOrders.accountId, accountId), eq(futuresOrders.status, "open"), like(futuresOrders.note, `%[${dep.id}]`)))
    .returning({ id: futuresOrders.id });
}

// ----- strategy 8 -----

async function run8(userId: string, dep: Deployment, positions: Record<string, number>) {
  const today = tradingDate();
  const instruments = await Promise.all(
    dep.instruments.map(async (i) => {
      const c = getContract(i.symbol)!;
      // Use the full-size contract's history (longer and identical prices for micros).
      const market = marketForContract(i.symbol);
      const history = getContract(market?.contracts[0] ?? i.symbol) ?? c;
      const bars = await getDailyCloses(history.yahoo, "10y", today);
      return { symbol: c.symbol, multiplier: c.multiplier, tick: c.tick, fee: c.fee, position: positions[c.symbol] ?? 0, bars };
    }),
  );
  const signals = await runStrategyEngine<SignalResult>("signal", { capital: n(dep.capital), risk_target: n(dep.riskTarget), instruments }, 60_000);
  const orders: OrderRecord[] = [];
  for (const s of signals.instruments) {
    if (!s.ready || !s.trade) continue;
    const side = s.trade > 0 ? "buy" : "sell";
    const qty = Math.abs(s.trade);
    const res = await placeFuturesOrder(userId, { symbol: s.symbol, side, type: "market", qty }, { note: orderTag(dep) });
    orders.push({ symbol: s.symbol, side, qty, ok: res.ok, message: res.message, type: "market" });
  }
  return { signals, orders, state: undefined, quiet: "No trades needed: all positions inside their buffers" };
}

// ----- strategy 27 -----

async function run27(userId: string, dep: Deployment, positions: Record<string, number>, accountId: string) {
  const def = getStrategy("carver_s27")!;
  const instruments = dep.instruments.map((i) => {
    const c = getContract(i.symbol)!;
    return { symbol: c.symbol, data: i.data, multiplier: c.multiplier, tick: c.tick, fee: c.fee, position: positions[c.symbol] ?? 0, trade_yahoo: c.yahoo };
  });
  const signals = await runStrategyEngine<Signal27Result>(def.commands.signal, { capital: n(dep.capital), risk_target: n(dep.riskTarget), instruments }, 90_000);
  // Replace this strategy's resting orders with the new ones.
  await cancelStrategyOrders(accountId, dep);
  const orders: OrderRecord[] = [];
  const tag = { note: orderTag(dep) };
  for (const s of signals.instruments) {
    if (!s.ready) continue;
    if (s.action === "market" && s.market_target != null && s.market_target !== s.current) {
      const q = s.market_target - s.current;
      const side = q > 0 ? "buy" : "sell";
      const res = await placeFuturesOrder(userId, { symbol: s.symbol, side, type: "market", qty: Math.abs(q) }, tag);
      orders.push({ symbol: s.symbol, side, qty: Math.abs(q), ok: res.ok, message: res.message, type: "market" });
      continue;
    }
    for (const [side, px] of [["buy", s.buy_limit], ["sell", s.sell_limit]] as const) {
      if (px == null) continue;
      const res = await placeFuturesOrder(userId, { symbol: s.symbol, side, type: "limit", qty: 1, limitPrice: px }, tag);
      orders.push({ symbol: s.symbol, side, qty: 1, ok: res.ok, message: res.message, type: "limit", limitPrice: px });
    }
  }
  return { signals, orders, state: undefined, quiet: "No orders: forecasts are zero (against the trend) and nothing is held" };
}

// ----- strategy 30 -----

async function run30(userId: string, dep: Deployment, positions: Record<string, number>) {
  const def = getStrategy("carver_s30")!;
  const state = (dep.state ?? {}) as S30State;
  const held = (root: string) =>
    Object.fromEntries(Object.entries(positions).filter(([s]) => getContract(s)?.root === root));
  const instruments = dep.instruments.map((i) => {
    const c = getContract(i.symbol)!;
    return { symbol: c.symbol, data: i.data, multiplier: c.multiplier, tick: c.tick, fee: c.fee, held: held(c.symbol), prev_legs: state.legs?.[c.symbol] ?? [] };
  });
  const structure = (dep.backtest as { structure?: string } | null)?.structure ?? "spread";
  const signals = await runStrategyEngine<Signal30Result>(
    def.commands.signal,
    { capital: n(dep.capital), risk_target: n(dep.riskTarget), structure, instruments },
    120_000,
  );
  const orders: OrderRecord[] = [];
  const legs: Record<string, string[]> = { ...(state.legs ?? {}) };
  for (const s of signals.instruments) {
    if (!s.ready) continue;
    // One combo order per spread: the first leg pays a tick of slippage, the others none
    // (the backtest charges half a tick per unit). Close old legs first after a roll.
    const h = held(s.symbol);
    const trades = Object.entries(s.targets)
      .map(([sym, target]) => ({ sym, q: target - (h[sym] ?? 0) }))
      .filter((t) => t.q !== 0)
      .sort((a, b) => Number(Boolean(s.targets[a.sym])) - Number(Boolean(s.targets[b.sym])));
    let first = true;
    for (const t of trades) {
      const side = t.q > 0 ? "buy" : "sell";
      const res = await placeFuturesOrder(
        userId,
        { symbol: t.sym, side, type: "market", qty: Math.abs(t.q) },
        { note: orderTag(dep), slippageTicks: first ? 1 : 0 },
      );
      first = false;
      orders.push({ symbol: t.sym, side, qty: Math.abs(t.q), ok: res.ok, message: res.message, type: "market" });
    }
    legs[s.symbol] = (s.legs ?? []).map((l) => l.symbol);
  }
  return { signals, orders, state: { ...state, legs }, quiet: "No trades needed: every spread is inside its buffer" };
}

// ----- scheduling -----

/** New York wall-clock parts. */
function nyParts(now = new Date()) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", hourCycle: "h23" });
  const parts = Object.fromEntries(f.formatToParts(now).map((p) => [p.type, p.value]));
  return { day: parts.weekday as string, hour: Number(parts.hour) };
}

const isWeekend = (isoDate: string) => {
  const d = new Date(`${isoDate}T12:00:00Z`).getUTCDay();
  return d === 0 || d === 6;
};

/** CME Globex: Sunday 18:00 to Friday 17:00 New York, with a daily break from 17:00 to 18:00. */
export function globexOpen(now = new Date()) {
  const { day, hour } = nyParts(now);
  if (day === "Sat") return false;
  if (day === "Sun") return hour >= 18;
  if (day === "Fri") return hour < 17;
  return hour !== 17;
}

/** Atomically claims a deployment's scheduled run so two page loads can't both trade. */
async function claim(dep: Deployment, def: StrategyDef): Promise<boolean> {
  const today = tradingDate();
  if (def.cadence === "daily") {
    if (isWeekend(today)) return false;
    const rows = await db
      .update(strategyDeployments)
      .set({ lastRunOn: today })
      .where(and(eq(strategyDeployments.id, dep.id), or(isNull(strategyDeployments.lastRunOn), lt(strategyDeployments.lastRunOn, today))))
      .returning({ id: strategyDeployments.id });
    return rows.length > 0;
  }
  if (!globexOpen()) return false;
  const cutoff = new Date(Date.now() - INTRADAY_EVERY_MS);
  const rows = await db
    .update(strategyDeployments)
    .set({ lastRunAt: new Date() })
    .where(and(eq(strategyDeployments.id, dep.id), or(isNull(strategyDeployments.lastRunAt), lt(strategyDeployments.lastRunAt, cutoff))))
    .returning({ id: strategyDeployments.id });
  return rows.length > 0;
}

export type RunOutcome = { deploymentId: string; strategy: string; signals: AnySignals; orders: OrderRecord[] } | { deploymentId: string; strategy: string; error: string };

async function runDeployment(userId: string, accountId: string, dep: Deployment, trigger: string, claimed: boolean): Promise<RunOutcome> {
  const today = tradingDate();
  try {
    await getFuturesAccount(userId); // settle the book first (marks, limit orders, margin)
    const positions = await currentPositions(accountId);
    const r =
      dep.strategy === "carver_s27" ? await run27(userId, dep, positions, accountId) : dep.strategy === "carver_s30" ? await run30(userId, dep, positions) : await run8(userId, dep, positions);
    const failed = r.orders.filter((o) => !o.ok).length;
    await db.insert(strategyRuns).values({
      deploymentId: dep.id,
      runOn: today,
      trigger,
      signals: r.signals as unknown as Record<string, unknown>,
      orders: r.orders,
      note: r.orders.length ? (failed ? `${failed} of ${r.orders.length} orders rejected` : null) : r.quiet,
    });
    await db
      .update(strategyDeployments)
      .set({ lastRunOn: today, lastRunAt: new Date(), ...(r.state ? { state: r.state as Record<string, unknown> } : {}) })
      .where(eq(strategyDeployments.id, dep.id));
    return { deploymentId: dep.id, strategy: dep.strategy, signals: r.signals, orders: r.orders };
  } catch (e) {
    console.error("[strategies] run failed", dep.strategy, e);
    // Release a scheduled claim so the next page load can retry, and record the failure.
    if (claimed) await db.update(strategyDeployments).set({ lastRunOn: dep.lastRunOn, lastRunAt: dep.lastRunAt }).where(eq(strategyDeployments.id, dep.id));
    await db.insert(strategyRuns).values({ deploymentId: dep.id, runOn: today, trigger, orders: [], note: `Run failed: ${(e as Error).message}` });
    return { deploymentId: dep.id, strategy: dep.strategy, error: (e as Error).message };
  }
}

/** Runs every active deployment that is due (daily ones once per weekday, intraday ones every 5 minutes). */
export async function runDueStrategies(userId: string): Promise<RunOutcome[]> {
  const account = await getOrCreateAccount(userId);
  const out: RunOutcome[] = [];
  for (const dep of await getActiveDeployments(account.id)) {
    const def = getStrategy(dep.strategy);
    if (!def || !(await claim(dep, def))) continue;
    out.push(await runDeployment(userId, account.id, dep, def.cadence === "daily" ? "daily" : "intraday", true));
  }
  return out;
}

/** Runs one deployment now (deploy, manual button). */
export async function runNow(userId: string, deploymentId: string, trigger: "deploy" | "manual"): Promise<RunOutcome | null> {
  const account = await getOrCreateAccount(userId);
  const [dep] = await db
    .select()
    .from(strategyDeployments)
    .where(and(eq(strategyDeployments.id, deploymentId), eq(strategyDeployments.accountId, account.id), eq(strategyDeployments.status, "active")));
  if (!dep) return null;
  return runDeployment(userId, account.id, dep, trigger, false);
}

export async function deployStrategy(userId: string, p: BacktestParams): Promise<{ ok: boolean; message: string }> {
  const v = validateParams(p);
  if (!v.ok) return v;
  const account = await getOrCreateAccount(userId);
  const active = await getActiveDeployments(account.id);
  if (active.some((d) => d.strategy === v.def.id)) return { ok: false, message: `${v.def.short} is already running. Stop it before deploying it again.` };
  const symbols = v.choices.map((c) => c.symbol);
  const positions = await currentPositions(account.id);
  // Calendar spreads trade single expiries, the others continuous contracts, so only 8 and 27 can clash.
  if (v.def.id !== "carver_s30") {
    for (const d of active.filter((d) => d.strategy !== "carver_s30")) {
      const clash = deploymentSymbols(d, positions).filter((s) => symbols.includes(s));
      if (clash.length) return { ok: false, message: `${getStrategy(d.strategy)?.short} already trades ${clash.join(", ")}. Pick other contracts (for example the micro or full-size one).` };
    }
  }
  const f = await getFuturesAccount(userId);
  const committed = active.reduce((a, d) => a + n(d.capital), 0);
  if (committed + v.capital > f.netLiq + 1e-6) {
    const left = Math.max(0, f.netLiq - committed);
    return {
      ok: false,
      message: `Capital across running strategies can't exceed your net liquidation value. ${left.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })} is left to allocate.`,
    };
  }
  const bt = await runBacktest(p);
  const [dep] = await db
    .insert(strategyDeployments)
    .values({
      accountId: account.id,
      strategy: v.def.id,
      capital: v.capital.toFixed(4),
      riskTarget: v.riskTarget.toFixed(4),
      instruments: v.choices.map(({ symbol, data }) => ({ symbol, data })),
      backtest: {
        ...(bt.ok ? { portfolio: bt.result.portfolio, portfolio_all_live: bt.result.portfolio_all_live } : {}),
        ...(v.structure ? { structure: v.structure } : {}),
      },
    })
    .returning();
  const res = await runNow(userId, dep!.id, "deploy");
  if (res && "error" in res) return { ok: true, message: `Deployed, but the first run failed: ${res.error}. Use "Run now" to retry.` };
  const orders = res && "orders" in res ? res.orders.filter((o) => o.ok) : [];
  if (v.def.id === "carver_s27") {
    const lim = orders.filter((o) => o.type === "limit").length;
    const mkt = orders.length - lim;
    return { ok: true, message: `Deployed. ${mkt ? `${mkt} market order${mkt > 1 ? "s" : ""} and ` : ""}${lim} limit order${lim === 1 ? "" : "s"} placed. Orders refresh every 5 minutes while this page is open.` };
  }
  return {
    ok: true,
    message: orders.length ? `Deployed. Placed ${orders.length} order${orders.length > 1 ? "s" : ""} to reach the target positions.` : "Deployed. No trades needed yet: every target rounds to your current holding.",
  };
}

export async function stopDeployment(userId: string, deploymentId: string, closePositions: boolean): Promise<{ ok: boolean; message: string }> {
  const account = await getOrCreateAccount(userId);
  const [dep] = await db
    .select()
    .from(strategyDeployments)
    .where(and(eq(strategyDeployments.id, deploymentId), eq(strategyDeployments.accountId, account.id), eq(strategyDeployments.status, "active")));
  if (!dep) return { ok: false, message: "That strategy isn't running." };
  const cancelled = await cancelStrategyOrders(account.id, dep);
  const orders: OrderRecord[] = [];
  if (closePositions) {
    const pos = await currentPositions(account.id);
    for (const s of deploymentSymbols(dep, pos)) {
      const q = pos[s] ?? 0;
      if (!q) continue;
      const side = q > 0 ? "sell" : "buy";
      const res = await placeFuturesOrder(userId, { symbol: s, side, type: "market", qty: Math.abs(q) }, { note: orderTag(dep) });
      orders.push({ symbol: s, side, qty: Math.abs(q), ok: res.ok, message: res.message, type: "market" });
    }
  }
  await db.update(strategyDeployments).set({ status: "stopped", stoppedAt: new Date() }).where(eq(strategyDeployments.id, dep.id));
  const extra = cancelled.length ? `; ${cancelled.length} resting order${cancelled.length > 1 ? "s" : ""} cancelled` : "";
  await db.insert(strategyRuns).values({ deploymentId: dep.id, runOn: tradingDate(), trigger: "stop", orders, note: (closePositions ? "Stopped and closed positions" : "Stopped; positions kept") + extra });
  const name = getStrategy(dep.strategy)?.short ?? "Strategy";
  return { ok: true, message: closePositions ? `${name} stopped and its positions closed.` : `${name} stopped. Its positions stay open in your futures account.` };
}

/** Everything the Strategies page needs for a signed-in user. Runs whatever is due first. */
export async function getStrategyView(userId: string) {
  const autoRuns = await runDueStrategies(userId);
  const account = await getOrCreateAccount(userId);
  const deps = await getActiveDeployments(account.id);
  const futures = await getFuturesAccount(userId);
  const holdings = Object.fromEntries(futures.holdings.map((h) => [h.symbol, h]));
  const positions = Object.fromEntries(futures.holdings.map((h) => [h.symbol, h.qty]));
  const runs = deps.length
    ? await db
        .select()
        .from(strategyRuns)
        .where(inArray(strategyRuns.deploymentId, deps.map((d) => d.id)))
        .orderBy(desc(strategyRuns.createdAt))
        .limit(40 * deps.length)
    : [];
  const working = futures.orders.filter((o) => o.status === "open");
  const deployments = deps.map((dep) => {
    const mine = runs.filter((r) => r.deploymentId === dep.id);
    const auto = autoRuns.find((r) => r.deploymentId === dep.id);
    const symbols = dep.strategy === "carver_s30" ? deploymentSymbols(dep, positions) : dep.instruments.map((i) => i.symbol);
    return {
      id: dep.id,
      strategy: dep.strategy as StrategyId,
      capital: n(dep.capital),
      riskTarget: n(dep.riskTarget),
      instruments: dep.instruments,
      structure: (dep.backtest as { structure?: string } | null)?.structure ?? null,
      backtest: dep.backtest as { portfolio?: PortfolioStats; portfolio_all_live?: PortfolioStats | null } | null,
      lastRunOn: dep.lastRunOn,
      lastRunAt: dep.lastRunAt?.toISOString() ?? null,
      createdAt: dep.createdAt.toISOString(),
      signals: (mine.find((r) => r.signals)?.signals ?? null) as unknown as AnySignals | null,
      positions: symbols.map((s) => ({ symbol: s, holding: holdings[s] ?? null })),
      workingOrders: working.filter((o) => o.note?.endsWith(`[${dep.id}]`)),
      runs: mine.slice(0, 15).map((r) => ({ id: r.id, runOn: r.runOn, trigger: r.trigger, orders: r.orders, note: r.note, createdAt: r.createdAt.toISOString() })),
      autoError: auto && "error" in auto ? auto.error : null,
    };
  });
  return {
    deployments,
    futures,
    committed: deployments.reduce((a, d) => a + d.capital, 0),
    globexOpen: globexOpen(),
    strategies: STRATEGIES.map((s) => s.id),
  };
}

export type StrategyView = Awaited<ReturnType<typeof getStrategyView>>;
export type DeploymentView = StrategyView["deployments"][number];
