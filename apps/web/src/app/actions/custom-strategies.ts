"use server";

import { schema } from "@paper/db";
import { and, desc, eq, gt, lt, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { runStrategyEngine } from "@/lib/strategies/python";
import { customStrategySpecSchema, type CustomStrategySpec } from "@/lib/custom-strategy/spec";

const { customStrategies, customStrategyRuns } = schema;
const MAX_RUNS_PER_MINUTE = 3;

export interface CustomBacktestResult {
  metrics: Record<string, number | null>;
  equityCurve: { date: string; equity: number; benchmark: number | null; drawdownPct: number }[];
  priceChart: {
    symbol: string;
    bars: { date: string; open: number; high: number; low: number; close: number }[];
    markers: { time: string; position: string; color: string; shape: string; text: string }[];
  };
  trades: {
    symbol: string; side: string; quantity: number; entry_date: string; exit_date: string; entry_price: number;
    exit_price: number; pnl: number; holding_days: number; exit_reason: string;
  }[];
  yearlyReturns: { period: number; returnPct: number }[];
  monthlyReturns: { period: string; returnPct: number }[];
  warnings: string[];
  data: { source: string; start: string; end: string };
}

async function currentUserId() {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user.id ?? null;
}

function validName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length >= 1 && name.length <= 80 ? name : null;
}

function validDescription(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const description = value.trim();
  return description.length <= 500 ? description : null;
}

export async function listCustomStrategies() {
  const userId = await currentUserId();
  if (!userId) return [];
  const rows = await db.select().from(customStrategies).where(eq(customStrategies.userId, userId)).orderBy(desc(customStrategies.updatedAt));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    spec: row.spec as unknown as CustomStrategySpec,
    lastBacktestSummary: row.lastBacktestSummary,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function saveCustomStrategy(input: {
  id?: string;
  name: string;
  description: string;
  spec: unknown;
}): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: "Sign in to save strategies." };
  const name = validName(input?.name);
  const description = validDescription(input?.description);
  const parsed = customStrategySpecSchema.safeParse(input?.spec);
  if (!name) return { ok: false, message: "Strategy name must be between 1 and 80 characters." };
  if (description === null) return { ok: false, message: "Description must be 500 characters or fewer." };
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid strategy settings." };
  if (input.id) {
    const [row] = await db.update(customStrategies).set({
      name, description, spec: parsed.data, updatedAt: new Date(),
    }).where(and(eq(customStrategies.id, input.id), eq(customStrategies.userId, userId))).returning({ id: customStrategies.id });
    if (!row) return { ok: false, message: "Saved strategy not found." };
    return { ok: true, id: row.id };
  }
  const [row] = await db.insert(customStrategies).values({ userId, name, description, spec: parsed.data }).returning({ id: customStrategies.id });
  return { ok: true, id: row!.id };
}

export async function duplicateCustomStrategy(id: string): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: "Sign in to duplicate strategies." };
  const [source] = await db.select().from(customStrategies).where(and(eq(customStrategies.id, id), eq(customStrategies.userId, userId))).limit(1);
  if (!source) return { ok: false, message: "Saved strategy not found." };
  const [copy] = await db.insert(customStrategies).values({
    userId, name: `Copy of ${source.name}`.slice(0, 80), description: source.description,
    spec: source.spec, lastBacktestSummary: null,
  }).returning({ id: customStrategies.id });
  return { ok: true, id: copy!.id };
}

export async function deleteCustomStrategy(id: string): Promise<{ ok: boolean; message?: string }> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: "Sign in to delete strategies." };
  const [row] = await db.delete(customStrategies).where(and(eq(customStrategies.id, id), eq(customStrategies.userId, userId))).returning({ id: customStrategies.id });
  return row ? { ok: true } : { ok: false, message: "Saved strategy not found." };
}

async function reserveRun(userId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
    const cutoff = new Date(Date.now() - 60_000);
    const [count] = await tx.select({ count: sql<number>`count(*)` }).from(customStrategyRuns)
      .where(and(eq(customStrategyRuns.userId, userId), gt(customStrategyRuns.createdAt, cutoff)));
    if (Number(count?.count ?? 0) >= MAX_RUNS_PER_MINUTE) return false;
    await tx.delete(customStrategyRuns).where(lt(customStrategyRuns.createdAt, new Date(Date.now() - 2 * 60 * 60 * 1000)));
    await tx.insert(customStrategyRuns).values({ userId });
    return true;
  });
}

export async function runCustomBacktest(input: {
  spec: unknown;
  savedStrategyId?: string;
}): Promise<{ ok: true; result: CustomBacktestResult } | { ok: false; message: string }> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: "Sign in to run custom backtests." };
  const parsed = customStrategySpecSchema.safeParse(input?.spec);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid strategy settings." };
  if (input.savedStrategyId) {
    const [owned] = await db.select({ id: customStrategies.id }).from(customStrategies).where(
      and(eq(customStrategies.id, input.savedStrategyId), eq(customStrategies.userId, userId)),
    ).limit(1);
    if (!owned) return { ok: false, message: "Saved strategy not found." };
  }
  if (!(await reserveRun(userId))) return { ok: false, message: "Backtest limit reached. Try again in a minute." };
  try {
    const result = await runStrategyEngine<CustomBacktestResult>("custom_backtest", { spec: parsed.data }, 30_000);
    if (input.savedStrategyId) {
      await db.update(customStrategies).set({
        lastBacktestSummary: { ...result.metrics, runAt: new Date().toISOString() },
        updatedAt: new Date(),
      }).where(and(eq(customStrategies.id, input.savedStrategyId), eq(customStrategies.userId, userId)));
    }
    return { ok: true, result };
  } catch (error) {
    console.error("[custom-strategy] backtest failed", error);
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, message: `Backtest failed: ${message}` };
  }
}
