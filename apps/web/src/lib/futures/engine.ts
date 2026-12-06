// Paper futures engine: leverage via margin, long and short, daily mark-to-market,
// and automatic liquidation when equity falls below maintenance margin.
//
// Cash model: futures share the paper account's cash. Opening a contract moves no cash,
// it only reserves initial margin. P&L moves into cash when it is settled: once a day
// (variation margin, at the first load of a new New York trading date) and whenever
// you add to, reduce or close a position.
import { schema } from "@paper/db";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../db";
import { getOrCreateAccount } from "../trading";
import { getContract, isExpirySymbol, roundToTick, type FuturesContract } from "./contracts";
import { getFuturesQuotes, type FuturesQuote } from "./data";

const { paperAccounts, futuresPositions, futuresOrders, futuresSettlements } = schema;

type Side = "buy" | "sell";
type OrderType = "market" | "limit";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface FuturesOrderInput {
  symbol: string;
  side: Side;
  type: OrderType;
  qty: number;
  limitPrice?: number;
}

/** Options only the strategy engine sets (never taken from a user's order ticket). */
export interface StrategyOrderOptions {
  note?: string; // tags the order, e.g. "strategy:<deployment id>"
  slippageTicks?: 0 | 1; // market orders: 1 tick by default; 0 for the second and later legs of a spread
}

export type FuturesOrderResult = { ok: true; status: "filled" | "open"; message: string } | { ok: false; message: string };

const n = (v: string | number | null | undefined) => (v == null ? 0 : Number(v));
const m4 = (v: number) => v.toFixed(4);
const p6 = (v: number) => v.toFixed(6);
const usd = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });
const sign = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);

/** Today's date in New York, the calendar the daily settlement runs on. */
export function tradingDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Market orders cross one tick of slippage; limit orders fill at the limit or better once reached. */
function fillPrice(c: FuturesContract, side: Side, type: OrderType, last: number, limit: number | null, slippageTicks = 1) {
  if (type === "market") return roundToTick(c, side === "buy" ? last + slippageTicks * c.tick : last - slippageTicks * c.tick);
  if (limit === null) return null;
  if (side === "buy" && last <= limit) return roundToTick(c, Math.min(last, limit));
  if (side === "sell" && last >= limit) return roundToTick(c, Math.max(last, limit));
  return null;
}

type PosRow = typeof futuresPositions.$inferSelect;

/** P&L not yet settled into cash, at the given marks. */
function unsettled(rows: PosRow[], marks: Record<string, number>) {
  let sum = 0;
  for (const r of rows) {
    const c = getContract(r.symbol);
    const mark = marks[r.symbol];
    if (!c || mark === undefined || r.qty === 0) continue;
    sum += (mark - n(r.settlePrice)) * r.qty * c.multiplier;
  }
  return sum;
}

function marginOf(rows: PosRow[], kind: "initial" | "maintenance") {
  return rows.reduce((a, r) => {
    const c = getContract(r.symbol);
    if (!c) return a;
    return a + Math.abs(r.qty) * (kind === "initial" ? c.initialMargin : c.maintenanceMargin);
  }, 0);
}

/** Initial margin reserved by open futures positions. Stock purchases can't spend it. */
export async function futuresMarginUsed(accountId: string) {
  const rows = await db.select().from(futuresPositions).where(eq(futuresPositions.accountId, accountId));
  return marginOf(rows, "initial");
}

/**
 * Applies one fill inside a transaction. Returns an error message (and changes nothing)
 * when the trade would increase exposure beyond available margin.
 */
async function applyFill(
  tx: Tx,
  accountId: string,
  orderId: string,
  c: FuturesContract,
  side: Side,
  qty: number,
  price: number,
  marks: Record<string, number>,
  opts: { skipMarginCheck?: boolean } = {},
): Promise<string | null> {
  const [account] = await tx.select().from(paperAccounts).where(eq(paperAccounts.id, accountId)).for("update");
  if (!account) return "Account not found";
  const rows = await tx.select().from(futuresPositions).where(eq(futuresPositions.accountId, accountId)).for("update");
  const pos = rows.find((r) => r.symbol === c.symbol);

  const P = pos?.qty ?? 0;
  const A = n(pos?.avgPrice);
  const S = n(pos?.settlePrice);
  const delta = side === "buy" ? qty : -qty;
  const fee = c.fee * qty;
  let cashFlow = -fee;
  let realized = 0;
  let newQty = P + delta;
  let newAvg = A;
  let newSettle = S;

  if (P === 0 || sign(P) === sign(delta)) {
    // Opening or adding: settle the existing contracts at the fill so one settle price covers all.
    if (P !== 0) cashFlow += (price - S) * P * c.multiplier;
    newAvg = (Math.abs(P) * A + qty * price) / (Math.abs(P) + qty);
    newSettle = price;
  } else {
    // Reducing, closing or flipping.
    const closed = Math.min(qty, Math.abs(P));
    const dir = sign(P);
    cashFlow += (price - S) * closed * dir * c.multiplier;
    realized = (price - A) * closed * dir * c.multiplier;
    newQty = P + delta;
    if (newQty !== 0 && sign(newQty) !== sign(P)) {
      newAvg = price; // flipped: the leftover contracts are a fresh position
      newSettle = price;
    }
  }

  const cashAfter = n(account.cashBalance) + cashFlow;
  if (!opts.skipMarginCheck && Math.abs(newQty) > Math.abs(P)) {
    const after = rows.filter((r) => r.symbol !== c.symbol).concat([{ ...(pos ?? ({} as PosRow)), symbol: c.symbol, qty: newQty, settlePrice: p6(newSettle) }]);
    const others = rows.filter((r) => r.symbol !== c.symbol);
    const netLiq = cashAfter + unsettled(others, marks);
    const needed = marginOf(after, "initial");
    if (needed > netLiq + 1e-6) {
      return `Not enough margin: ${qty} ${c.symbol} needs ${usd(needed - marginOf(rows, "initial"))} more initial margin and only ${usd(Math.max(0, netLiq - marginOf(rows, "initial")))} is available.`;
    }
  }

  const today = tradingDate();
  await tx.update(paperAccounts).set({ cashBalance: m4(cashAfter) }).where(eq(paperAccounts.id, accountId));
  if (pos) {
    await tx
      .update(futuresPositions)
      .set({
        qty: newQty,
        avgPrice: p6(newQty === 0 ? 0 : newAvg),
        settlePrice: p6(newSettle),
        realizedPnl: m4(n(pos.realizedPnl) + realized - fee),
      })
      .where(and(eq(futuresPositions.accountId, accountId), eq(futuresPositions.symbol, c.symbol)));
  } else {
    await tx.insert(futuresPositions).values({
      accountId,
      symbol: c.symbol,
      qty: newQty,
      avgPrice: p6(newAvg),
      settlePrice: p6(newSettle),
      settledOn: today,
      realizedPnl: m4(-fee),
    });
  }
  await tx
    .update(futuresOrders)
    .set({ status: "filled", fillPrice: p6(price), fee: m4(fee), realizedPnl: m4(realized), filledAt: new Date() })
    .where(eq(futuresOrders.id, orderId));
  return null;
}

const marksFrom = (quotes: Record<string, FuturesQuote>) => Object.fromEntries(Object.entries(quotes).map(([s, q]) => [s, q.price]));

/** Single-expiry contracts (calendar-spread legs) held or working in the book: they need their own quotes. */
async function bookExpirySymbols(accountId: string) {
  const pos = await db.select({ symbol: futuresPositions.symbol, qty: futuresPositions.qty }).from(futuresPositions).where(eq(futuresPositions.accountId, accountId));
  const open = await db
    .select({ symbol: futuresOrders.symbol })
    .from(futuresOrders)
    .where(and(eq(futuresOrders.accountId, accountId), eq(futuresOrders.status, "open")));
  return [...new Set([...pos.filter((p) => p.qty !== 0), ...open].map((r) => r.symbol).filter(isExpirySymbol))];
}

/** Quotes for every continuous contract plus the expiries this account holds (and `also`). */
export async function getBookQuotes(accountId: string, also: string[] = []) {
  return getFuturesQuotes(undefined, [...(await bookExpirySymbols(accountId)), ...also]);
}

export async function placeFuturesOrder(userId: string, input: FuturesOrderInput, opts: StrategyOrderOptions = {}): Promise<FuturesOrderResult> {
  const c = getContract(input.symbol);
  if (!c) return { ok: false, message: "Unknown contract." };
  const qty = Number(input.qty);
  if (!Number.isInteger(qty) || qty < 1 || qty > 500) return { ok: false, message: "Contracts must be a whole number from 1 to 500." };
  const limit = input.type === "limit" ? roundToTick(c, Number(input.limitPrice)) : null;
  if (input.type === "limit" && (!limit || limit <= 0)) return { ok: false, message: "Enter a limit price above zero." };

  const account = await getOrCreateAccount(userId);
  const quotes = await getBookQuotes(account.id, [c.symbol]);
  const q = quotes[c.symbol];
  if (!q) return { ok: false, message: `No price for ${c.symbol} right now. Try again in a minute.` };
  await syncFuturesAccount(account.id, quotes);
  const price = fillPrice(c, input.side, input.type, q.price, limit, opts.slippageTicks ?? 1);

  return db.transaction(async (tx) => {
    const [order] = await tx
      .insert(futuresOrders)
      .values({ accountId: account.id, symbol: c.symbol, side: input.side, type: input.type, qty, limitPrice: limit === null ? null : p6(limit), note: opts.note ?? null })
      .returning();
    const verb = input.side === "buy" ? "Bought" : "Sold";
    if (price === null) {
      return { ok: true as const, status: "open" as const, message: `Limit ${input.side} ${qty} ${c.symbol} at ${limit} is working.` };
    }
    const err = await applyFill(tx, account.id, order!.id, c, input.side, qty, price, marksFrom(quotes));
    if (err) {
      await tx.update(futuresOrders).set({ status: "rejected", note: opts.note ? `${opts.note} · ${err}` : err }).where(eq(futuresOrders.id, order!.id));
      return { ok: false as const, message: err };
    }
    return { ok: true as const, status: "filled" as const, message: `${verb} ${qty} ${c.symbol} at ${price.toFixed(c.decimals)}.` };
  });
}

export async function cancelFuturesOrder(userId: string, orderId: string) {
  const account = await getOrCreateAccount(userId);
  const updated = await db
    .update(futuresOrders)
    .set({ status: "cancelled" })
    .where(and(eq(futuresOrders.id, orderId), eq(futuresOrders.accountId, account.id), eq(futuresOrders.status, "open")))
    .returning({ id: futuresOrders.id });
  return updated.length ? { ok: true, message: "Order cancelled." } : { ok: false, message: "That order is no longer open." };
}

/**
 * Brings the futures book up to date: fills working limit orders, runs the daily
 * settlement, then liquidates if equity is below maintenance margin.
 * Returns a note when a liquidation happened.
 */
export async function syncFuturesAccount(accountId: string, quotes: Record<string, FuturesQuote>): Promise<string | null> {
  const marks = marksFrom(quotes);

  // 1. Working limit orders.
  const open = await db.select().from(futuresOrders).where(and(eq(futuresOrders.accountId, accountId), eq(futuresOrders.status, "open")));
  for (const o of open) {
    const c = getContract(o.symbol);
    const q = quotes[o.symbol];
    if (!c || !q) continue;
    const price = fillPrice(c, o.side, o.type, q.price, o.limitPrice === null ? null : n(o.limitPrice));
    if (price === null) continue;
    await db.transaction(async (tx) => {
      // Re-check under a row lock so two page loads can't fill the same order twice.
      const [locked] = await tx.select().from(futuresOrders).where(eq(futuresOrders.id, o.id)).for("update");
      if (locked?.status !== "open") return;
      const err = await applyFill(tx, accountId, o.id, c, o.side, o.qty, price, marks);
      if (err) await tx.update(futuresOrders).set({ status: "rejected", note: o.note ? `${o.note} · ${err}` : err }).where(eq(futuresOrders.id, o.id));
    });
  }

  // 2. Daily mark-to-market: move yesterday's P&L into cash and reset the settle price.
  const today = tradingDate();
  await db.transaction(async (tx) => {
    const rows = await tx.select().from(futuresPositions).where(eq(futuresPositions.accountId, accountId)).for("update");
    const due = rows.filter((r) => r.qty !== 0 && r.settledOn < today && marks[r.symbol] !== undefined);
    if (!due.length) return;
    const [account] = await tx.select().from(paperAccounts).where(eq(paperAccounts.id, accountId)).for("update");
    let cash = n(account!.cashBalance);
    for (const r of due) {
      const c = getContract(r.symbol)!;
      const mark = marks[r.symbol]!;
      const amount = (mark - n(r.settlePrice)) * r.qty * c.multiplier;
      cash += amount;
      await tx
        .update(futuresPositions)
        .set({ settlePrice: p6(mark), settledOn: today })
        .where(and(eq(futuresPositions.accountId, accountId), eq(futuresPositions.symbol, r.symbol)));
      await tx.insert(futuresSettlements).values({ accountId, symbol: r.symbol, qty: r.qty, fromPrice: r.settlePrice, toPrice: p6(mark), amount: m4(amount) });
    }
    await tx.update(paperAccounts).set({ cashBalance: m4(cash) }).where(eq(paperAccounts.id, accountId));
  });

  // 3. Margin call: liquidate the biggest positions first until equity covers maintenance.
  const liquidated: string[] = [];
  for (let guard = 0; guard < 20; guard++) {
    const closed = await db.transaction(async (tx) => {
      const [account] = await tx.select().from(paperAccounts).where(eq(paperAccounts.id, accountId)).for("update");
      const rows = (await tx.select().from(futuresPositions).where(eq(futuresPositions.accountId, accountId)).for("update")).filter((r) => r.qty !== 0);
      if (!rows.length) return null;
      const netLiq = n(account!.cashBalance) + unsettled(rows, marks);
      if (netLiq >= marginOf(rows, "maintenance")) return null;
      const target = rows
        .filter((r) => marks[r.symbol] !== undefined)
        .sort((a, b) => Math.abs(b.qty) * getContract(b.symbol)!.maintenanceMargin - Math.abs(a.qty) * getContract(a.symbol)!.maintenanceMargin)[0];
      if (!target) return null;
      const c = getContract(target.symbol)!;
      const side: Side = target.qty > 0 ? "sell" : "buy";
      const qty = Math.abs(target.qty);
      const price = fillPrice(c, side, "market", marks[c.symbol]!, null)!;
      const [order] = await tx
        .insert(futuresOrders)
        .values({ accountId, symbol: c.symbol, side, type: "market", qty, note: "Margin call liquidation" })
        .returning();
      await applyFill(tx, accountId, order!.id, c, side, qty, price, marks, { skipMarginCheck: true });
      return `${qty} ${c.symbol}`;
    });
    if (!closed) break;
    liquidated.push(closed);
  }
  return liquidated.length ? `Margin call: equity fell below maintenance margin, so ${liquidated.join(" and ")} ${liquidated.length > 1 ? "were" : "was"} closed at market.` : null;
}

export interface FuturesHolding {
  symbol: string;
  name: string;
  qty: number;
  avgPrice: number;
  last: number | null;
  settlePrice: number;
  openPnl: number; // vs your average entry
  unsettledPnl: number; // vs the last settlement (not yet in cash)
  dayPnl: number | null;
  notional: number;
  initialMargin: number;
  maintenanceMargin: number;
  realized: number;
  source: "yahoo" | "proxy" | null;
}

/** Everything the futures pages and the portfolio need, after a sync. */
export async function getFuturesAccount(userId: string) {
  const account = await getOrCreateAccount(userId);
  const quotes = await getBookQuotes(account.id);
  const alert = await syncFuturesAccount(account.id, quotes);

  const [fresh] = await db.select().from(paperAccounts).where(eq(paperAccounts.id, account.id));
  const rows = await db.select().from(futuresPositions).where(eq(futuresPositions.accountId, account.id));
  const marks = marksFrom(quotes);

  const holdings: FuturesHolding[] = rows
    .filter((r) => r.qty !== 0)
    .map((r) => {
      const c = getContract(r.symbol)!;
      const q = quotes[r.symbol];
      const last = q?.price ?? null;
      const mark = last ?? n(r.settlePrice);
      return {
        symbol: r.symbol,
        name: c.name,
        qty: r.qty,
        avgPrice: n(r.avgPrice),
        last,
        settlePrice: n(r.settlePrice),
        openPnl: (mark - n(r.avgPrice)) * r.qty * c.multiplier,
        unsettledPnl: (mark - n(r.settlePrice)) * r.qty * c.multiplier,
        dayPnl: last !== null && q?.prevClose ? (last - q.prevClose) * r.qty * c.multiplier : null,
        notional: Math.abs(r.qty) * mark * c.multiplier,
        initialMargin: Math.abs(r.qty) * c.initialMargin,
        maintenanceMargin: Math.abs(r.qty) * c.maintenanceMargin,
        realized: n(r.realizedPnl),
        source: q?.source ?? null,
      };
    })
    .sort((a, b) => b.notional - a.notional);

  const cash = n(fresh!.cashBalance);
  const unsettledPnl = unsettled(rows, marks);
  const netLiq = cash + unsettledPnl;
  const marginUsed = marginOf(rows, "initial");
  const maintenance = marginOf(rows, "maintenance");

  const orders = await db
    .select()
    .from(futuresOrders)
    .where(eq(futuresOrders.accountId, account.id))
    .orderBy(desc(futuresOrders.createdAt))
    .limit(100);
  const settlements = await db
    .select()
    .from(futuresSettlements)
    .where(eq(futuresSettlements.accountId, account.id))
    .orderBy(desc(futuresSettlements.createdAt))
    .limit(30);

  return {
    alert,
    cash,
    netLiq,
    unsettledPnl,
    openPnl: holdings.reduce((a, h) => a + h.openPnl, 0),
    realized: rows.reduce((a, r) => a + n(r.realizedPnl), 0),
    marginUsed,
    maintenance,
    available: netLiq - marginUsed,
    notional: holdings.reduce((a, h) => a + h.notional, 0),
    holdings,
    orders: orders.map((o) => ({
      id: o.id,
      symbol: o.symbol,
      side: o.side,
      type: o.type,
      qty: o.qty,
      limitPrice: o.limitPrice === null ? null : n(o.limitPrice),
      status: o.status,
      fillPrice: o.fillPrice === null ? null : n(o.fillPrice),
      fee: n(o.fee),
      realizedPnl: o.realizedPnl === null ? null : n(o.realizedPnl),
      note: o.note,
      createdAt: o.createdAt.toISOString(),
    })),
    settlements: settlements.map((s) => ({
      id: s.id,
      symbol: s.symbol,
      qty: s.qty,
      fromPrice: n(s.fromPrice),
      toPrice: n(s.toPrice),
      amount: n(s.amount),
      createdAt: s.createdAt.toISOString(),
    })),
  };
}

export type FuturesAccount = Awaited<ReturnType<typeof getFuturesAccount>>;
