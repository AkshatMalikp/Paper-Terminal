// Paper order engine. Runs inside the web app for now; the plan moves fills to the
// long-lived server process once live tick streaming lands.
import { schema } from "@paper/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { getLastPrices, type LivePrice } from "./prices";
import { futuresMarginUsed, getFuturesAccount } from "./futures/engine";

const { paperAccounts, orders, fills, positions } = schema;

export const SLIPPAGE_BPS = 5; // market orders pay 0.05% worse than the last trade

export type Side = "buy" | "sell";
export type OrderType = "market" | "limit";

export interface OrderInput {
  symbol: string;
  side: Side;
  type: OrderType;
  qty: number;
  limitPrice?: number;
  timeInForce?: "day" | "gtc";
}

export type OrderResult =
  | { ok: true; status: "filled" | "open"; orderId: string; message: string }
  | { ok: false; message: string };

const n = (v: string | null | undefined) => (v == null ? 0 : Number(v));
const money = (v: number) => v.toFixed(4);
const fmt = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** The user's paper account, created with $100,000 if it does not exist yet. */
export async function getOrCreateAccount(userId: string) {
  const [existing] = await db.select().from(paperAccounts).where(eq(paperAccounts.userId, userId)).limit(1);
  if (existing) return existing;
  const [created] = await db.insert(paperAccounts).values({ userId }).returning();
  return created!;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Applies one fill inside a transaction: moves cash and updates the position.
 * Returns an error message instead of filling if cash or shares are short.
 */
async function applyFill(
  tx: Tx,
  accountId: string,
  orderId: string,
  side: Side,
  symbol: string,
  qty: number,
  price: number,
): Promise<string | null> {
  const [account] = await tx.select().from(paperAccounts).where(eq(paperAccounts.id, accountId)).for("update");
  if (!account) return "Account not found";
  const [pos] = await tx
    .select()
    .from(positions)
    .where(and(eq(positions.accountId, accountId), eq(positions.symbol, symbol)))
    .for("update");

  const cash = n(account.cashBalance);
  const held = n(pos?.qty);
  const avg = n(pos?.avgCost);
  const cost = qty * price;

  if (side === "buy") {
    if (cost > cash + 1e-6) return `Not enough cash: this needs ${fmt(cost)} and you have ${fmt(cash)}.`;
    const newQty = held + qty;
    const newAvg = (held * avg + cost) / newQty;
    await tx.update(paperAccounts).set({ cashBalance: money(cash - cost) }).where(eq(paperAccounts.id, accountId));
    if (pos) {
      await tx
        .update(positions)
        .set({ qty: String(newQty), avgCost: money(newAvg) })
        .where(and(eq(positions.accountId, accountId), eq(positions.symbol, symbol)));
    } else {
      await tx.insert(positions).values({ accountId, symbol, qty: String(newQty), avgCost: money(newAvg) });
    }
  } else {
    if (qty > held + 1e-9) return `Not enough shares: you hold ${held} ${symbol}.`;
    const realized = n(pos?.realizedPnl) + qty * (price - avg);
    await tx.update(paperAccounts).set({ cashBalance: money(cash + cost) }).where(eq(paperAccounts.id, accountId));
    await tx
      .update(positions)
      .set({ qty: String(held - qty), realizedPnl: money(realized) })
      .where(and(eq(positions.accountId, accountId), eq(positions.symbol, symbol)));
  }

  await tx.insert(fills).values({ orderId, qty: String(qty), price: money(price) });
  await tx.update(orders).set({ status: "filled" }).where(eq(orders.id, orderId));
  return null;
}

/** Fill price for a market order, or for a limit order whose price has been reached. Null = not yet. */
function fillPrice(side: Side, type: OrderType, last: number, limit: number | null) {
  if (type === "market") return side === "buy" ? last * (1 + SLIPPAGE_BPS / 1e4) : last * (1 - SLIPPAGE_BPS / 1e4);
  if (limit === null) return null;
  if (side === "buy" && last <= limit) return Math.min(last, limit);
  if (side === "sell" && last >= limit) return Math.max(last, limit);
  return null;
}

export async function placeOrder(userId: string, input: OrderInput): Promise<OrderResult> {
  const symbol = input.symbol.trim().toUpperCase();
  const qty = Number(input.qty);
  const limit = input.type === "limit" ? Number(input.limitPrice) : null;

  if (!/^[A-Z.]{1,10}$/.test(symbol)) return { ok: false, message: "Unknown symbol." };
  if (!Number.isInteger(qty) || qty < 1 || qty > 1_000_000) return { ok: false, message: "Quantity must be a whole number of shares." };
  if (input.type === "limit" && (!limit || limit <= 0)) return { ok: false, message: "Enter a limit price above zero." };

  const prices = await getLastPrices([symbol]);
  const live = prices[symbol];
  if (!live) return { ok: false, message: `No price available for ${symbol} right now.` };

  const account = await getOrCreateAccount(userId);

  // Early checks so an obviously unaffordable limit order is not left open.
  const [pos] = await db
    .select()
    .from(positions)
    .where(and(eq(positions.accountId, account.id), eq(positions.symbol, symbol)));
  const refPrice = limit ?? live.price;
  // Cash held as initial margin for futures can't be spent on stock.
  const spendable = n(account.cashBalance) - (await futuresMarginUsed(account.id));
  if (input.side === "buy" && qty * refPrice > spendable + 1e-6)
    return {
      ok: false,
      message: `Not enough cash: about ${fmt(qty * refPrice)} needed, ${fmt(Math.max(0, spendable))} available${spendable < n(account.cashBalance) ? " after futures margin" : ""}.`,
    };
  if (input.side === "sell" && qty > n(pos?.qty))
    return { ok: false, message: `You hold ${n(pos?.qty)} ${symbol}. Short selling isn't supported yet.` };

  const price = fillPrice(input.side, input.type, live.price, limit);

  return db.transaction(async (tx) => {
    const [order] = await tx
      .insert(orders)
      .values({
        accountId: account.id,
        symbol,
        side: input.side,
        type: input.type,
        qty: String(qty),
        limitPrice: limit === null ? null : money(limit),
        timeInForce: input.timeInForce ?? (input.type === "limit" ? "gtc" : "day"),
      })
      .returning();
    if (price === null) {
      return {
        ok: true as const,
        status: "open" as const,
        orderId: order!.id,
        message: `Limit ${input.side} for ${qty} ${symbol} at ${fmt(limit!)} is open. It fills when the price gets there.`,
      };
    }
    const err = await applyFill(tx, account.id, order!.id, input.side, symbol, qty, price);
    if (err) {
      await tx.update(orders).set({ status: "rejected" }).where(eq(orders.id, order!.id));
      return { ok: false as const, message: err };
    }
    return {
      ok: true as const,
      status: "filled" as const,
      orderId: order!.id,
      message: `${input.side === "buy" ? "Bought" : "Sold"} ${qty} ${symbol} at ${fmt(price)}.`,
    };
  });
}

export async function cancelOrder(userId: string, orderId: string): Promise<{ ok: boolean; message: string }> {
  const account = await getOrCreateAccount(userId);
  const updated = await db
    .update(orders)
    .set({ status: "cancelled" })
    .where(and(eq(orders.id, orderId), eq(orders.accountId, account.id), eq(orders.status, "open")))
    .returning({ id: orders.id });
  return updated.length ? { ok: true, message: "Order cancelled." } : { ok: false, message: "That order is no longer open." };
}

/** Fills any open limit orders whose price has been reached. Called whenever the portfolio loads. */
export async function sweepOpenOrders(accountId: string, prices: Record<string, LivePrice>) {
  const open = await db.select().from(orders).where(and(eq(orders.accountId, accountId), eq(orders.status, "open")));
  for (const o of open) {
    const live = prices[o.symbol];
    if (!live) continue;
    const price = fillPrice(o.side, o.type, live.price, o.limitPrice === null ? null : n(o.limitPrice));
    if (price === null) continue;
    await db.transaction(async (tx) => {
      const err = await applyFill(tx, accountId, o.id, o.side, o.symbol, n(o.qty), price);
      if (err) await tx.update(orders).set({ status: "rejected" }).where(eq(orders.id, o.id));
    });
  }
}

export interface Holding {
  symbol: string;
  qty: number;
  avgCost: number;
  last: number | null;
  prevClose: number | null;
  marketValue: number;
  costBasis: number;
  unrealized: number;
  unrealizedPct: number;
  dayChange: number | null;
  realized: number;
}

export async function getPortfolio(userId: string) {
  const account = await getOrCreateAccount(userId);
  const allPositions = await db.select().from(positions).where(eq(positions.accountId, account.id));
  const openOrders = await db.select({ symbol: orders.symbol }).from(orders).where(and(eq(orders.accountId, account.id), eq(orders.status, "open")));
  const prices = await getLastPrices([...allPositions.filter((p) => n(p.qty) > 0).map((p) => p.symbol), ...openOrders.map((o) => o.symbol)]);

  if (openOrders.length) await sweepOpenOrders(account.id, prices);
  // Settles futures and may move cash, so it runs before cash is read below.
  const futures = await getFuturesAccount(userId);

  // Re-read after possible fills.
  const [fresh] = await db.select().from(paperAccounts).where(eq(paperAccounts.id, account.id));
  const posRows = await db.select().from(positions).where(eq(positions.accountId, account.id));
  const holdings: Holding[] = posRows
    .filter((p) => n(p.qty) > 0)
    .map((p) => {
      const qty = n(p.qty);
      const avgCost = n(p.avgCost);
      const live = prices[p.symbol];
      const last = live?.price ?? null;
      const costBasis = qty * avgCost;
      const marketValue = last === null ? costBasis : qty * last;
      return {
        symbol: p.symbol,
        qty,
        avgCost,
        last,
        prevClose: live?.prevClose ?? null,
        marketValue,
        costBasis,
        unrealized: marketValue - costBasis,
        unrealizedPct: costBasis ? ((marketValue - costBasis) / costBasis) * 100 : 0,
        dayChange: last !== null && live?.prevClose ? qty * (last - live.prevClose) : null,
        realized: n(p.realizedPnl),
      };
    })
    .sort((a, b) => b.marketValue - a.marketValue);

  const history = await db
    .select({
      id: orders.id,
      symbol: orders.symbol,
      side: orders.side,
      type: orders.type,
      qty: orders.qty,
      limitPrice: orders.limitPrice,
      status: orders.status,
      createdAt: orders.createdAt,
      fillPrice: fills.price,
      filledAt: fills.filledAt,
    })
    .from(orders)
    .leftJoin(fills, eq(fills.orderId, orders.id))
    .where(eq(orders.accountId, account.id))
    .orderBy(desc(orders.createdAt))
    .limit(100);

  const cash = n(fresh!.cashBalance);
  const invested = holdings.reduce((a, h) => a + h.marketValue, 0);
  const equity = cash + invested + futures.unsettledPnl;
  const starting = n(fresh!.startingCash);
  const realized = posRows.reduce((a, p) => a + n(p.realizedPnl), 0);

  return {
    account: { id: fresh!.id, cash, starting },
    summary: {
      equity,
      invested,
      unrealized: holdings.reduce((a, h) => a + h.unrealized, 0),
      realized,
      dayChange: holdings.reduce((a, h) => a + (h.dayChange ?? 0), 0),
      totalReturn: equity - starting,
      totalReturnPct: starting ? ((equity - starting) / starting) * 100 : 0,
    },
    holdings,
    futures,
    history: history.map((h) => ({
      ...h,
      qty: n(h.qty),
      limitPrice: h.limitPrice === null ? null : n(h.limitPrice),
      fillPrice: h.fillPrice === null ? null : n(h.fillPrice),
      createdAt: h.createdAt.toISOString(),
      filledAt: h.filledAt ? h.filledAt.toISOString() : null,
    })),
  };
}

export type Portfolio = Awaited<ReturnType<typeof getPortfolio>>;

/** Cash and shares held for one symbol, for the order ticket. */
export async function getTradingContext(userId: string, symbol: string) {
  const account = await getOrCreateAccount(userId);
  const sym = symbol.toUpperCase();
  const [pos] = await db
    .select()
    .from(positions)
    .where(and(eq(positions.accountId, account.id), eq(positions.symbol, sym)));
  const open = await db
    .select({ id: orders.id, side: orders.side, qty: orders.qty, limitPrice: orders.limitPrice })
    .from(orders)
    .where(and(eq(orders.accountId, account.id), eq(orders.status, "open"), inArray(orders.symbol, [sym])));
  return {
    cash: Math.max(0, n(account.cashBalance) - (await futuresMarginUsed(account.id))),
    shares: n(pos?.qty),
    avgCost: n(pos?.avgCost),
    openOrders: open.map((o) => ({ id: o.id, side: o.side, qty: n(o.qty), limitPrice: n(o.limitPrice) })),
  };
}
