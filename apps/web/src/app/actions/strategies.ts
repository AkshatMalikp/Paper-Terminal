"use server";

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { type BacktestParams, type BacktestResult, deployStrategy, runBacktest, runNow, stopDeployment } from "@/lib/strategies/engine";
import { getStrategy, type StrategyId } from "@/lib/strategies/universe";

async function userId() {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user.id ?? null;
}

const clean = (p: BacktestParams): BacktestParams => ({
  strategy: (getStrategy(String(p?.strategy ?? "carver_s8"))?.id ?? "carver_s8") as StrategyId,
  capital: Number(p?.capital),
  riskTarget: Number(p?.riskTarget),
  symbols: Array.isArray(p?.symbols) ? p.symbols.map(String).slice(0, 12) : [],
  structure: p?.structure ? String(p.structure) : undefined,
});

export async function runBacktestAction(p: BacktestParams): Promise<{ ok: true; result: BacktestResult } | { ok: false; message: string }> {
  if (!(await userId())) return { ok: false, message: "Sign in to run backtests." };
  return runBacktest(clean(p));
}

export async function deployStrategyAction(p: BacktestParams) {
  const id = await userId();
  if (!id) return { ok: false, message: "Sign in to deploy a strategy." };
  try {
    return await deployStrategy(id, clean(p));
  } catch (e) {
    console.error("[strategies] deploy failed", e);
    return { ok: false, message: "Something went wrong deploying the strategy." };
  }
}

export async function runNowAction(deploymentId: string) {
  const id = await userId();
  if (!id) return { ok: false, message: "Sign in first." };
  const res = await runNow(id, String(deploymentId), "manual");
  if (!res) return { ok: false, message: "That strategy isn't running." };
  if ("error" in res) return { ok: false, message: `Run failed: ${res.error}` };
  const done = res.orders.filter((o) => o.ok).length;
  const bad = res.orders.length - done;
  const lim = res.orders.filter((o) => o.ok && o.type === "limit").length;
  return {
    ok: bad === 0,
    message: res.orders.length
      ? `Done: ${done} order${done === 1 ? "" : "s"} placed${lim ? ` (${lim} resting limit${lim === 1 ? "" : "s"})` : ""}${bad ? `, ${bad} rejected` : ""}.`
      : "Done: no trades needed.",
  };
}

export async function stopStrategyAction(deploymentId: string, closePositions: boolean) {
  const id = await userId();
  if (!id) return { ok: false, message: "Sign in first." };
  return stopDeployment(id, String(deploymentId), Boolean(closePositions));
}
