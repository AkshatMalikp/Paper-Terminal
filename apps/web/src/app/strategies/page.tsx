import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { usd } from "@/components/market/format";
import { AppShell } from "@/components/shell/app-shell";
import { DeploymentControls, IntradayRefresher } from "@/components/strategies/deployment-controls";
import { StrategyBuilder, type StrategyOption } from "@/components/strategies/strategy-builder";
import { formatPrice, getContract } from "@/lib/futures/contracts";
import { getSession } from "@/lib/session";
import { type DeploymentView, getStrategyView, type Signal27Result, type Signal30Result, type SignalResult } from "@/lib/strategies/engine";
import { getStrategy, STRATEGIES } from "@/lib/strategies/universe";

export const metadata = { title: "Strategies · Paper Terminal" };

export default function StrategiesPage() {
  return (
    <AppShell>
      <div className="space-y-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Strategies</h1>
          <p className="text-sm text-white/50">Backtest systematic futures strategies, then deploy them to run your paper futures account. Several can run side by side.</p>
        </div>
        <Suspense fallback={<div className="glass h-[420px] animate-pulse rounded-2xl" />}>
          <Body />
        </Suspense>
      </div>
    </AppShell>
  );
}

async function Body() {
  await connection();
  const session = await getSession();
  if (!session) {
    return (
      <div className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm">
        <span className="text-white/60">Sign in to backtest and deploy strategies with your paper account.</span>
        <Link href="/sign-in?next=/strategies" className="rounded-xl bg-amber-400 px-4 py-1.5 font-semibold text-black">
          Sign in
        </Link>
      </div>
    );
  }
  const view = await getStrategyView(session.user.id);
  const strategies: StrategyOption[] = STRATEGIES.map((d) => ({
    ...d,
    markets: d.markets.map((m) => ({
      ...m,
      contracts: m.contracts.map((s) => {
        const c = getContract(s)!;
        return { symbol: c.symbol, name: c.name, multiplier: c.multiplier, micro: Boolean(c.micro), initialMargin: c.initialMargin };
      }),
    })),
  }));
  const running = view.deployments.map((d) => d.strategy);
  return (
    <>
      {running.includes("carver_s27") && <IntradayRefresher />}
      {view.deployments.map((d) => (
        <LiveDeployment key={d.id} dep={d} globexOpen={view.globexOpen} />
      ))}
      <StrategyBuilder strategies={strategies} netLiq={view.futures.netLiq} committed={view.committed} running={running} />
    </>
  );
}

const num = (v: number | undefined | null, d = 2) => (v == null || !Number.isFinite(v) ? "–" : v.toFixed(d));

function LiveDeployment({ dep, globexOpen }: { dep: DeploymentView; globexOpen: boolean }) {
  const def = getStrategy(dep.strategy)!;
  const markets = dep.instruments.map((i) => i.symbol).join(", ");
  const last = def.cadence === "intraday" ? (dep.lastRunAt ? new Date(dep.lastRunAt).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }) + " ET" : "never") : (dep.lastRunOn ?? "never");
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
          </span>
          <div>
            <h2 className="font-semibold text-white">
              Live: {def.name} <span className="font-mono text-xs text-white/40">S{def.number}</span>
              <Link href={`/strategies/learn/${def.number}`} className="ml-2 text-xs font-normal text-amber-300/80 hover:text-amber-200">
                Learn →
              </Link>
            </h2>
            <p className="text-xs text-white/45">
              {usd(dep.capital)} capital · {(dep.riskTarget * 100).toFixed(0)}% risk target · {dep.structure ? `${dep.structure}s in ` : ""}
              {markets} · last run {last}
              {def.cadence === "intraday" && !globexOpen && " · CME closed, orders refresh when it reopens"}
            </p>
          </div>
        </div>
        <DeploymentControls deploymentId={dep.id} runLabel={def.cadence === "intraday" ? "Refresh orders now" : "Rebalance now"} />
      </div>
      {dep.autoError && <div className="border-b border-white/10 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">The latest automatic run failed: {dep.autoError}</div>}
      {dep.strategy === "carver_s27" ? <Table27 dep={dep} /> : dep.strategy === "carver_s30" ? <Table30 dep={dep} /> : <Table8 dep={dep} />}
      <div className="grid gap-3 border-t border-white/10 p-4 lg:grid-cols-[1fr_1.4fr]">
        <div className="text-xs text-white/45">
          <div className="mb-1 text-[11px] uppercase tracking-wider text-white/40">How it runs</div>
          {def.howItRuns}
          {dep.signals && (
            <span>
              {" "}
              IDM {num(dep.signals.idm)} · weight per market {`${(dep.signals.weight * 100).toFixed(0)}%`}.
            </span>
          )}
        </div>
        <div>
          <div className="mb-1 text-[11px] uppercase tracking-wider text-white/40">Activity</div>
          <ul className="max-h-48 space-y-1 overflow-y-auto pr-1 text-xs">
            {dep.runs.map((r) => (
              <li key={r.id} className="rounded-lg bg-white/[0.03] px-2.5 py-1.5">
                <span className="font-mono text-white/40">
                  {def.cadence === "intraday" ? new Date(r.createdAt).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : r.runOn}
                </span>{" "}
                <span className="text-white/60">{r.trigger}</span>
                {r.orders.length > 0 && (
                  <span className="text-white/75">
                    {" · "}
                    {r.orders
                      .map((o) => `${o.side} ${o.qty} ${o.symbol}${o.type === "limit" && o.limitPrice != null ? ` @ ${o.limitPrice}` : ""}${o.ok ? "" : " (rejected)"}`)
                      .join(", ")}
                  </span>
                )}
                {r.note && <span className="text-white/45"> · {r.note}</span>}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

const th = "px-4 py-2 font-medium";
const thr = "px-4 py-2 text-right font-medium";

function ContractCell({ symbol }: { symbol: string }) {
  const c = getContract(symbol);
  return (
    <Link href={`/futures/${symbol}`} className="flex items-center gap-2">
      <span className="min-w-12 font-mono font-semibold text-accent hover:underline">{symbol}</span>
      <span className="text-white/60">{c?.name ?? ""}</span>
    </Link>
  );
}

function Table8({ dep }: { dep: DeploymentView }) {
  const sig = dep.signals as SignalResult | null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wider text-white/40">
          <tr>
            <th className={th}>Contract</th>
            <th className={thr}>Signal close</th>
            <th className={th}>Forecast (−20 … +20)</th>
            <th className={thr}>Vol</th>
            <th className={thr}>Optimal</th>
            <th className={thr}>Buffer</th>
            <th className={thr}>Target</th>
            <th className={thr}>Holding</th>
            <th className={thr}>Open P&amp;L</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.05]">
          {dep.positions.map(({ symbol, holding }) => {
            const s = sig?.instruments.find((x) => x.symbol === symbol);
            const c = getContract(symbol)!;
            return (
              <tr key={symbol} className="hover:bg-white/[0.04]">
                <td className="px-4 py-2">
                  <ContractCell symbol={symbol} />
                </td>
                <td className="px-4 py-2 text-right font-mono text-white/70">
                  {s?.price != null ? formatPrice(c, s.price) : "–"}
                  <div className="text-[10px] text-white/35">{s?.date ?? s?.reason ?? ""}</div>
                </td>
                <td className="px-4 py-2">
                  <ForecastBar value={s?.ready ? (s.forecast ?? 0) : null} />
                </td>
                <td className="px-4 py-2 text-right font-mono text-white/60">{s?.vol_pct != null ? `${s.vol_pct.toFixed(0)}%` : "–"}</td>
                <td className="px-4 py-2 text-right font-mono text-white/60">{num(s?.optimal)}</td>
                <td className="px-4 py-2 text-right font-mono text-xs text-white/45">{s?.lower != null ? `${s.lower} … ${s.upper}` : "–"}</td>
                <td className="px-4 py-2 text-right font-mono text-white">{s?.target ?? "–"}</td>
                <td className={`px-4 py-2 text-right font-mono ${holding && holding.qty !== (s?.target ?? holding.qty) ? "text-amber-300" : "text-white"}`}>{holding?.qty ?? 0}</td>
                <PnlCell pnl={holding?.openPnl} />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Table27({ dep }: { dep: DeploymentView }) {
  const sig = dep.signals as Signal27Result | null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[960px] text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wider text-white/40">
          <tr>
            <th className={th}>Contract</th>
            <th className={thr}>Price</th>
            <th className={thr} title="5-day EWMA of daily settlements, in the traded contract's prices">Equilibrium</th>
            <th className={th}>Forecast (−20 … +20)</th>
            <th className={thr} title="EWMAC 16/64: the forecast is zero when it points the other way">Trend</th>
            <th className={thr} title="Smaller bets when volatility is high relative to its history">Vol mult</th>
            <th className={thr}>Target</th>
            <th className={thr}>Holding</th>
            <th className={thr}>Working orders</th>
            <th className={thr}>Open P&amp;L</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.05]">
          {dep.positions.map(({ symbol, holding }) => {
            const s = sig?.instruments.find((x) => x.symbol === symbol);
            const c = getContract(symbol)!;
            const working = dep.workingOrders.filter((o) => o.symbol === symbol);
            return (
              <tr key={symbol} className="hover:bg-white/[0.04]">
                <td className="px-4 py-2">
                  <ContractCell symbol={symbol} />
                  {s?.held_contract && <div className="text-[10px] text-white/35">signals from {s.held_contract}</div>}
                </td>
                <td className="px-4 py-2 text-right font-mono text-white/70">
                  {s?.trade_price != null ? formatPrice(c, s.trade_price) : "–"}
                  <div className="text-[10px] text-white/35">{s?.reason ?? (s?.as_of ? new Date(s.as_of).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }) + " ET" : "")}</div>
                </td>
                <td className="px-4 py-2 text-right font-mono text-white/60">{s?.equilibrium != null ? formatPrice(c, s.equilibrium) : "–"}</td>
                <td className="px-4 py-2">
                  <ForecastBar value={s?.ready ? (s.forecast ?? 0) : null} />
                </td>
                <td className={`px-4 py-2 text-right font-mono text-xs ${(s?.trend ?? 0) >= 0 ? "text-emerald-300/80" : "text-rose-300/80"}`}>{num(s?.trend, 1)}</td>
                <td className="px-4 py-2 text-right font-mono text-xs text-white/60">{num(s?.vol_mult)}</td>
                <td className="px-4 py-2 text-right font-mono text-white">
                  {s?.ready ? s.target : "–"}
                  {s?.optimal != null && <div className="text-[10px] text-white/35">{s.optimal.toFixed(2)}</div>}
                </td>
                <td className={`px-4 py-2 text-right font-mono ${holding && s?.ready && holding.qty !== s.target ? "text-amber-300" : "text-white"}`}>{holding?.qty ?? 0}</td>
                <td className="px-4 py-2 text-right font-mono text-xs text-white/70">
                  {working.length
                    ? working.map((o) => (
                        <div key={o.id} className={o.side === "buy" ? "text-emerald-300/80" : "text-rose-300/80"}>
                          {o.side} {o.qty} @ {o.limitPrice != null ? formatPrice(c, o.limitPrice) : "mkt"}
                        </div>
                      ))
                    : "–"}
                </td>
                <PnlCell pnl={holding?.openPnl} />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Table30({ dep }: { dep: DeploymentView }) {
  const sig = dep.signals as Signal30Result | null;
  const holdings = Object.fromEntries(dep.positions.map((p) => [p.symbol, p.holding]));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[960px] text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wider text-white/40">
          <tr>
            <th className={th}>Market</th>
            <th className={th}>Legs (weight · price)</th>
            <th className={thr} title="Weighted sum of the leg prices">Spread</th>
            <th className={th}>Forecast (−20 … +20)</th>
            <th className={thr}>Trend / carry</th>
            <th className={thr}>Units: target</th>
            <th className={th}>Holding per leg</th>
            <th className={thr}>Open P&amp;L</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.05]">
          {dep.instruments.map(({ symbol }) => {
            const s = sig?.instruments.find((x) => x.symbol === symbol);
            const c = getContract(symbol)!;
            const legSyms = [...new Set([...(s?.legs ?? []).map((l) => l.symbol), ...dep.positions.filter((p) => getContract(p.symbol)?.root === symbol).map((p) => p.symbol)])];
            const pnl = legSyms.reduce((a, l) => a + (holdings[l]?.openPnl ?? 0), 0);
            const anyHeld = legSyms.some((l) => holdings[l]);
            return (
              <tr key={symbol} className="align-top hover:bg-white/[0.04]">
                <td className="px-4 py-2">
                  <div className="font-mono font-semibold text-accent">{symbol}</div>
                  <div className="text-[11px] text-white/50">{c.name}</div>
                  {s?.roll && <div className="text-[10px] text-amber-300">rolled to new expiries</div>}
                </td>
                <td className="px-4 py-2 font-mono text-xs">
                  {s?.legs?.map((l) => (
                    <div key={l.symbol}>
                      <Link href={`/futures/${l.symbol}`} className="text-accent hover:underline">
                        {l.symbol}
                      </Link>{" "}
                      <span className="text-white/45">
                        {l.weight > 0 ? "+" : ""}
                        {l.weight} · {formatPrice(c, l.price)}
                      </span>
                    </div>
                  )) ?? <span className="text-white/35">{s?.reason ?? "–"}</span>}
                </td>
                <td className="px-4 py-2 text-right font-mono text-white/70">
                  {s?.synthetic_price != null ? s.synthetic_price.toFixed(c.decimals) : "–"}
                  <div className="text-[10px] text-white/35">{s?.date ?? ""}</div>
                </td>
                <td className="px-4 py-2">
                  <ForecastBar value={s?.ready ? (s.forecast ?? 0) : null} />
                </td>
                <td className="px-4 py-2 text-right font-mono text-xs text-white/60">
                  {num(s?.trend, 1)} / {num(s?.carry, 1)}
                </td>
                <td className="px-4 py-2 text-right font-mono text-white">
                  {s?.target_units ?? "–"}
                  {s?.optimal != null && (
                    <div className="text-[10px] text-white/35">
                      {s.optimal.toFixed(2)} · buffer {s.lower}…{s.upper}
                    </div>
                  )}
                </td>
                <td className="px-4 py-2 font-mono text-xs">
                  {legSyms.length
                    ? legSyms.map((l) => {
                        const q = holdings[l]?.qty ?? 0;
                        const want = s?.targets?.[l];
                        return (
                          <div key={l} className={want !== undefined && want !== q ? "text-amber-300" : "text-white/75"}>
                            {l} {q > 0 ? "+" : ""}
                            {q}
                          </div>
                        );
                      })
                    : "–"}
                </td>
                <PnlCell pnl={anyHeld ? pnl : undefined} />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PnlCell({ pnl }: { pnl: number | undefined }) {
  return <td className={`px-4 py-2 text-right font-mono ${pnl != null && pnl < 0 ? "text-rose-300" : "text-emerald-300"}`}>{pnl != null ? usd(pnl) : "–"}</td>;
}

function ForecastBar({ value }: { value: number | null }) {
  if (value == null) return <span className="text-white/30">–</span>;
  const pct = Math.min(100, (Math.abs(value) / 20) * 50);
  const long = value >= 0;
  return (
    <div className="flex items-center gap-2">
      <div className="relative h-1.5 w-32 rounded-full bg-white/10">
        <div className="absolute inset-y-0 left-1/2 w-px bg-white/30" />
        <div
          className={`absolute inset-y-0 rounded-full ${long ? "bg-emerald-400" : "bg-rose-400"}`}
          style={long ? { left: "50%", width: `${pct}%` } : { right: "50%", width: `${pct}%` }}
        />
      </div>
      <span className={`w-12 font-mono text-xs ${long ? "text-emerald-300" : "text-rose-300"}`}>{value.toFixed(1)}</span>
    </div>
  );
}
