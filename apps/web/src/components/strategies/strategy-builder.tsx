"use client";

import { AreaSeries, ColorType, createChart, type IChartApi } from "lightweight-charts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { deployStrategyAction, runBacktestAction } from "@/app/actions/strategies";
import { usd } from "@/components/market/format";
import type { BacktestResult, HourlyInstrumentStats, InstrumentStats, PortfolioStats } from "@/lib/strategies/engine";
import type { StrategyDef, StrategyId } from "@/lib/strategies/universe";

interface MarketOption {
  key: string;
  label: string;
  note?: string;
  contracts: { symbol: string; name: string; multiplier: number; micro: boolean; initialMargin: number }[];
}

export type StrategyOption = Omit<StrategyDef, "markets"> & { markets: MarketOption[] };

function defaultPicks(def: StrategyOption, capital: number) {
  const micro = def.defaultMicro === "always" || capital < 500_000;
  return Object.fromEntries(def.markets.map((m) => [m.key, (micro ? m.contracts.find((c) => c.micro) : null)?.symbol ?? m.contracts[0]!.symbol])) as Record<string, string | null>;
}

export function StrategyBuilder({
  strategies,
  netLiq,
  committed,
  running: active,
  initial,
}: {
  strategies: StrategyOption[];
  netLiq: number;
  committed: number;
  running: StrategyId[];
  initial?: StrategyId;
}) {
  const router = useRouter();
  const free = Math.max(0, netLiq - committed);
  const defaultCapital = Math.max(10_000, Math.floor((free || netLiq) / 1000) * 1000 || 100_000);
  const [sid, setSid] = useState<StrategyId>(initial ?? strategies[0]!.id);
  const def = strategies.find((s) => s.id === sid)!;
  const markets = def.markets;
  const [capital, setCapital] = useState(String(defaultCapital));
  const [risk, setRisk] = useState(def.risk.default);
  const [structure, setStructure] = useState(def.structures?.[0]?.id);
  const preferMicro = def.defaultMicro === "always" || Number(capital) < 500_000;
  const [picked, setPicked] = useState<Record<string, string | null>>(() => defaultPicks(def, defaultCapital));
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deployMsg, setDeployMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [period, setPeriod] = useState<"live" | "full">("live");
  const [running, startRun] = useTransition();
  const [deploying, startDeploy] = useTransition();

  function pickStrategy(id: StrategyId) {
    const d = strategies.find((s) => s.id === id)!;
    setSid(id);
    setRisk(d.risk.default);
    setStructure(d.structures?.[0]?.id);
    setPicked(defaultPicks(d, Number(capital) || defaultCapital));
    setResult(null);
    setError(null);
    setDeployMsg(null);
    setConfirm(false);
  }

  const symbols = Object.values(picked).filter((s): s is string => Boolean(s));
  const params = { strategy: sid, capital: Number(capital), riskTarget: risk / 100, symbols, structure };
  const paramsKey = JSON.stringify(params);
  const [resultKey, setResultKey] = useState<string | null>(null);
  const stale = result !== null && resultKey !== paramsKey;

  function runBacktest() {
    setError(null);
    setDeployMsg(null);
    startRun(async () => {
      const res = await runBacktestAction(params);
      if (res.ok) {
        setResult(res.result);
        setResultKey(paramsKey);
        setPeriod(res.result.portfolio_all_live ? "live" : "full");
      } else setError(res.message);
    });
  }

  function deploy() {
    setDeployMsg(null);
    startDeploy(async () => {
      const res = await deployStrategyAction(params);
      setDeployMsg(res);
      setConfirm(false);
      if (res.ok) router.refresh();
    });
  }

  const stats: PortfolioStats | null = result ? (period === "live" && result.portfolio_all_live ? result.portfolio_all_live : result.portfolio) : null;

  const isRunning = active.includes(sid);
  const hourly = sid === "carver_s27";
  const units = sid === "carver_s30" ? "spread units" : "contracts";

  return (
    <div className="space-y-3">
    <section className="glass rounded-2xl p-4">
      <div className="mb-3 flex flex-wrap gap-1.5">
        {strategies.map((s) => (
          <button
            key={s.id}
            onClick={() => pickStrategy(s.id)}
            className={`rounded-xl px-3 py-1.5 text-left text-xs transition ${s.id === sid ? "bg-amber-400 text-black" : "glass-input text-white/65 hover:text-white"}`}
          >
            <span className="font-mono">S{s.number}</span> · {s.name}
            {active.includes(s.id) && <span className={`ml-1.5 inline-block h-1.5 w-1.5 rounded-full ${s.id === sid ? "bg-black/70" : "bg-emerald-400"}`} title="Running" />}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <div className="text-[11px] uppercase tracking-[0.2em] text-accent">{def.source}</div>
          <h2 className="mt-1 text-lg font-semibold text-white">{def.name}</h2>
          <p className="mt-1 text-sm text-white/60">{def.summary}</p>
          <Link
            href={`/strategies/learn/${def.number}`}
            className="mt-2 inline-flex items-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-400/20"
          >
            📖 Learn how {def.short} works
          </Link>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {def.tags.map((t) => (
            <span key={t} className="rounded-full bg-white/5 px-2.5 py-1 text-[11px] text-white/55">
              {t}
            </span>
          ))}
        </div>
      </div>
      {def.caveats && (
        <ul className="mt-3 space-y-1 rounded-xl border border-amber-400/20 bg-amber-400/[0.05] px-3 py-2 text-xs text-amber-100/80">
          {def.caveats.map((c) => (
            <li key={c}>• {c}</li>
          ))}
        </ul>
      )}
    </section>
    <section className="grid gap-3 xl:grid-cols-[360px_1fr]">
      {/* ---------- configuration ---------- */}
      <div className="glass flex flex-col gap-4 rounded-2xl p-4">
        <h2 className="font-semibold text-white">Build your portfolio</h2>
        <label className="block text-xs text-white/50">
          Capital to allocate
          <div className="glass-input mt-1 flex items-center rounded-xl px-3">
            <span className="text-white/40">$</span>
            <input
              inputMode="numeric"
              value={capital}
              onChange={(e) => setCapital(e.target.value.replace(/[^\d]/g, ""))}
              className="w-full bg-transparent px-2 py-2 font-mono text-white outline-none"
            />
          </div>
          <span className="mt-1 block text-[11px] text-white/35">
            Account net liquidation {usd(netLiq)}
            {committed > 0 && ` · ${usd(free)} not yet allocated to a running strategy`}
          </span>
        </label>
        <label className="block text-xs text-white/50">
          <span className="flex justify-between">
            <span>Risk target (annual volatility)</span>
            <span className="font-mono text-white">{risk}%</span>
          </span>
          <input type="range" min={def.risk.min} max={def.risk.max} step={1} value={risk} onChange={(e) => setRisk(Number(e.target.value))} className="mt-2 w-full accent-amber-400" />
          <span className="block text-[11px] text-white/35">{def.risk.hint}</span>
        </label>
        {def.structures && (
          <div className="text-xs text-white/50">
            <div className="mb-1.5">Structure</div>
            <div className="glass-input flex rounded-lg p-0.5 text-[11px]">
              {def.structures.map((st) => (
                <button key={st.id} onClick={() => setStructure(st.id)} className={`flex-1 rounded-md px-2 py-1 ${structure === st.id ? "bg-amber-400 text-black" : "text-white/60"}`}>
                  {st.label}
                </button>
              ))}
            </div>
            <span className="mt-1 block text-[11px] text-white/35">{def.structures.find((st) => st.id === structure)?.hint}</span>
          </div>
        )}
        <div>
          <div className="mb-1.5 text-xs text-white/50">Markets</div>
          <div className="space-y-1.5">
            {markets.map((m) => {
              const sel = picked[m.key];
              return (
                <div key={m.key} className={`rounded-xl border px-3 py-2 transition ${sel ? "border-amber-400/30 bg-amber-400/[0.06]" : "border-white/10 bg-white/[0.02]"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-white/85">
                      <input
                        type="checkbox"
                        checked={Boolean(sel)}
                        onChange={(e) => setPicked((p) => ({ ...p, [m.key]: e.target.checked ? (m.contracts.find((c) => c.micro && preferMicro) ?? m.contracts[0]!).symbol : null }))}
                        className="accent-amber-400"
                      />
                      {m.label}
                    </label>
                    {sel && m.contracts.length > 1 && (
                      <div className="glass-input flex rounded-lg p-0.5 text-[11px]">
                        {m.contracts.map((c) => (
                          <button
                            key={c.symbol}
                            onClick={() => setPicked((p) => ({ ...p, [m.key]: c.symbol }))}
                            className={`rounded-md px-2 py-0.5 font-mono ${sel === c.symbol ? "bg-amber-400 text-black" : "text-white/60"}`}
                          >
                            {c.symbol}
                          </button>
                        ))}
                      </div>
                    )}
                    {sel && m.contracts.length === 1 && <span className="font-mono text-[11px] text-white/50">{sel}</span>}
                  </div>
                  {sel && (
                    <div className="mt-0.5 text-[10px] text-white/35">
                      ${m.contracts.find((c) => c.symbol === sel)!.multiplier.toLocaleString()} per point · {usd(m.contracts.find((c) => c.symbol === sel)!.initialMargin)} margin
                      {m.note ? ` · ${m.note}` : ""}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <p className="mt-1.5 text-[11px] text-white/35">
            {sid === "carver_s30"
              ? "Each spread trades two expiries of one market (three for a triplet), chosen by the strategy and rolled automatically."
              : hourly
                ? "Micro contracts are 1/10 the size. This strategy needs many contracts per market, so micros are the default."
                : "Micro contracts are 1/10 the size, so smaller accounts can hold whole contracts."}
          </p>
        </div>
        <button
          onClick={runBacktest}
          disabled={running || !symbols.length}
          className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-black transition hover:bg-amber-300 disabled:opacity-50"
        >
          {running ? (hourly ? "Simulating hourly bars in Python…" : "Running backtest in Python…") : result && !stale ? "Run again" : "Run backtest"}
        </button>
        {error && <p className="text-xs text-rose-300">{error}</p>}
      </div>

      {/* ---------- results ---------- */}
      <div className="glass flex min-h-[420px] flex-col rounded-2xl">
        {!result ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-sm text-white/45">
            <div className="font-mono text-accent">{running ? "computing…" : "no backtest yet"}</div>
            {hourly
              ? "Pick capital, risk and markets, then run an hourly backtest on the last ~20 months of free Yahoo 60-minute bars."
              : "Pick capital, risk and markets, then run a backtest on decades of exchange settlement data."}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
              <div>
                <h2 className="font-semibold text-white">Backtest</h2>
                <p className="text-[11px] text-white/40">
                  {stats?.start} to {stats?.end} · {def.dataNote}
                  {stale && <span className="ml-1 text-amber-300">· settings changed, run again</span>}
                </p>
                {result.saved && (
                  <p className="mt-1 text-[11px] text-sky-300/80">
                    Saved backtest, computed offline on licensed research data
                    {result.saved.exact
                      ? "."
                      : `. Closest saved settings: $${Math.round(result.saved.capital).toLocaleString()} capital, ${Math.round(result.saved.risk_target * 100)}% risk, ${result.saved.symbols.split(",").join(" + ")}.`}
                  </p>
                )}
              </div>
              {result.portfolio_all_live && (
                <div className="glass-input flex rounded-lg p-0.5 text-[11px]">
                  {(["live", "full"] as const).map((p) => (
                    <button key={p} onClick={() => setPeriod(p)} className={`rounded-md px-2.5 py-1 ${period === p ? "bg-white/15 text-white" : "text-white/50"}`}>
                      {p === "live" ? `All markets live (since ${result.portfolio_all_live!.start.slice(0, 4)})` : `Full history (since ${result.portfolio.start.slice(0, 4)})`}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {stats && (
              <div className="grid grid-cols-2 gap-px bg-white/5 sm:grid-cols-3 lg:grid-cols-6">
                <Stat label="Annual return" value={`${fx(stats.annual_return_pct, 1, "%")}`} tone={stats.annual_return_pct ?? undefined} />
                <Stat label="Volatility" value={`${fx(stats.annual_vol_pct, 1, "%")}`} sub={`target ${risk}%`} />
                <Stat label="Sharpe" value={fx(stats.sharpe, 2)} sub={`${fx(stats.gross_sharpe, 2)} before costs`} />
                <Stat label="Max drawdown" value={`${fx(stats.max_drawdown_pct, 1, "%")}`} tone={-1} />
                <Stat label="Costs / year" value={`${fx(stats.annual_costs_pct, 2, "%")}`} />
                <Stat label="Months up" value={`${fx(stats.pct_months_positive, 0, "%")}`} sub={`skew ${fx(stats.monthly_skew, 2)}`} />
              </div>
            )}
            <EquityChart curve={result.equity_curve} from={period === "live" && result.portfolio_all_live ? result.portfolio_all_live.start : undefined} />
            <YearStrip yearly={result.yearly} />
            {(result.warnings?.length || result.costs_note) && (
              <div className="space-y-1 border-t border-white/10 px-4 py-2 text-[11px]">
                {result.warnings?.map((w) => (
                  <p key={w} className="text-amber-200/85">⚠ {w}</p>
                ))}
                {result.costs_note && <p className="text-white/40">{result.costs_note}</p>}
              </div>
            )}
            {hourly ? <HourlyTable rows={result.instruments as HourlyInstrumentStats[]} /> : <DailyTable rows={result.instruments as InstrumentStats[]} units={units} legs={result.legs_at_data_end} />}
            <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
              <p className="max-w-xl text-[11px] text-white/35">
                {hourly
                  ? "Hourly backtest on Yahoo's free 60-minute bars; daily inputs from research data (WRDS / LSEG Datastream, personal-use licence). Live trading uses delayed Yahoo prices and your paper account's fees and margin."
                  : "Past performance on research data (WRDS / LSEG Datastream, personal-use licence; CME markets end April 2026). Live trading uses delayed Yahoo prices and your paper account's fees and margin."}
              </p>
              {isRunning ? (
                <span className="text-xs text-white/45">{def.short} is already running. Stop it to deploy it again.</span>
              ) : !confirm ? (
                <button
                  disabled={stale || deploying}
                  onClick={() => setConfirm(true)}
                  className="rounded-xl bg-emerald-400 px-4 py-2 text-sm font-semibold text-black hover:bg-emerald-300 disabled:opacity-40"
                >
                  Deploy to paper account
                </button>
              ) : (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-white/60">
                    {sid === "carver_s30"
                      ? `Trade ${structure} legs in ${symbols.join(", ")} with ${usd(Number(capital))} and rebalance daily?`
                      : hourly
                        ? `Trade ${symbols.join(", ")} with ${usd(Number(capital))}, refreshing limit orders every 5 minutes while this page is open?`
                        : `Trade ${symbols.join(", ")} with ${usd(Number(capital))} and rebalance daily?`}
                  </span>
                  <button disabled={deploying} onClick={deploy} className="rounded-xl bg-emerald-400 px-3 py-1.5 font-semibold text-black">
                    {deploying ? "Deploying…" : "Confirm"}
                  </button>
                  <button onClick={() => setConfirm(false)} className="text-white/40 hover:text-white/70">
                    Cancel
                  </button>
                </div>
              )}
            </div>
            {deployMsg && <p className={`px-4 pb-3 text-xs ${deployMsg.ok ? "text-emerald-300" : "text-rose-300"}`}>{deployMsg.message}</p>}
          </>
        )}
      </div>
    </section>
    </div>
  );
}

function DailyTable({ rows, units, legs }: { rows: InstrumentStats[]; units: string; legs?: Record<string, string> }) {
  return (
    <div className="overflow-x-auto border-t border-white/10">
      <table className="w-full min-w-[720px] text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wider text-white/40">
          <tr>
            <th className="px-4 py-2 font-medium">{legs ? "Spread" : "Contract"}</th>
            <th className="px-4 py-2 font-medium">Since</th>
            <th className="px-4 py-2 text-right font-medium">Net P&amp;L</th>
            <th className="px-4 py-2 text-right font-medium">Sharpe</th>
            <th className="px-4 py-2 text-right font-medium" title={`Average absolute position in ${units}`}>Avg position</th>
            <th className="px-4 py-2 text-right font-medium">Avg |forecast|</th>
            <th className="px-4 py-2 text-right font-medium">Long / short</th>
            <th className="px-4 py-2 text-right font-medium">Turnover</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.05]">
          {rows.map((i) => (
            <tr key={i.instrument}>
              <td className="px-4 py-2">
                <span className="font-mono font-semibold text-accent">{i.instrument}</span>
                {legs?.[i.instrument] && <div className="font-mono text-[10px] text-white/35" title="Datastream codes of the legs at the end of the data">{legs[i.instrument]}</div>}
              </td>
              <td className="px-4 py-2 font-mono text-xs text-white/45">
                {i.start.slice(0, 4)}–{i.end.slice(0, 7)}
              </td>
              <td className={`px-4 py-2 text-right font-mono ${i.net_pnl_usd >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{usd(i.net_pnl_usd)}</td>
              <td className="px-4 py-2 text-right font-mono text-white/75">{i.sharpe == null ? "–" : fx(i.sharpe, 2)}</td>
              <td
                className={`px-4 py-2 text-right font-mono ${i.avg_abs_position < 0.5 ? "text-amber-300" : "text-white/75"}`}
                title={i.avg_abs_position < 0.5 ? "Usually rounds to zero: try the micro contract or more capital" : ""}
              >
                {fx(i.avg_abs_position, 1)}
              </td>
              <td className="px-4 py-2 text-right font-mono text-white/60">{fx(i.avg_abs_forecast, 1)}</td>
              <td className="px-4 py-2 text-right font-mono text-xs text-white/60">
                {fx(i.pct_time_long, 0, "%")} / {fx(i.pct_time_short, 0, "%")}
              </td>
              <td className="px-4 py-2 text-right font-mono text-xs text-white/60">{i.turnover_round_trips_per_year?.toFixed(1) ?? "–"}×/yr</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HourlyTable({ rows }: { rows: HourlyInstrumentStats[] }) {
  return (
    <div className="overflow-x-auto border-t border-white/10">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wider text-white/40">
          <tr>
            <th className="px-4 py-2 font-medium">Contract</th>
            <th className="px-4 py-2 text-right font-medium">Net P&amp;L</th>
            <th className="px-4 py-2 text-right font-medium" title="Before commissions and slippage">Gross P&amp;L</th>
            <th className="px-4 py-2 text-right font-medium">Sharpe</th>
            <th className="px-4 py-2 text-right font-medium">Fills (limit / market)</th>
            <th className="px-4 py-2 text-right font-medium">Costs</th>
            <th className="px-4 py-2 text-right font-medium" title="Contracts held at a forecast of +10. Below 10 the one-lot grid is too coarse.">Avg position @10</th>
            <th className="px-4 py-2 text-right font-medium">Flat / long / short</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.05]">
          {rows.map((i) => (
            <tr key={i.instrument}>
              <td className="px-4 py-2">
                <span className="font-mono font-semibold text-accent">{i.instrument}</span>
                <div className="text-[10px] text-white/35">
                  {i.source} · {i.start} to {i.end}
                </div>
              </td>
              <td className={`px-4 py-2 text-right font-mono ${i.net_pnl_usd >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{usd(i.net_pnl_usd)}</td>
              <td className={`px-4 py-2 text-right font-mono text-xs ${i.gross_pnl_usd >= 0 ? "text-emerald-300/70" : "text-rose-300/70"}`}>{usd(i.gross_pnl_usd)}</td>
              <td className="px-4 py-2 text-right font-mono text-white/75">{i.sharpe == null ? "–" : fx(i.sharpe, 2)}</td>
              <td className="px-4 py-2 text-right font-mono text-xs text-white/60">
                {i.limit_fills} / {i.market_fills}
              </td>
              <td className="px-4 py-2 text-right font-mono text-xs text-white/60">{usd(i.commission_usd + i.slippage_usd)}</td>
              <td className={`px-4 py-2 text-right font-mono ${i.avg_position_at_forecast_10 < 10 ? "text-amber-300" : "text-white/75"}`}>{fx(i.avg_position_at_forecast_10, 1)}</td>
              <td className="px-4 py-2 text-right font-mono text-xs text-white/60">
                {fx(i.pct_time_flat, 0, "%")} / {fx(i.pct_time_long, 0, "%")} / {fx(i.pct_time_short, 0, "%")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Formats a number that may be missing (null when undefined, e.g. a Sharpe ratio with zero volatility). */
function fx(v: number | null | undefined, digits: number, suffix = "") {
  return v == null || !Number.isFinite(v) ? "–" : `${v.toFixed(digits)}${suffix}`;
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: number }) {
  const cls = tone === undefined ? "text-white" : tone >= 0 ? "text-emerald-300" : "text-rose-300";
  return (
    <div className="bg-background/60 px-4 py-3">
      <div className="text-[10px] uppercase tracking-wider text-white/40">{label}</div>
      <div className={`mt-0.5 font-mono text-lg ${cls}`}>{value}</div>
      {sub && <div className="text-[10px] text-white/35">{sub}</div>}
    </div>
  );
}

function EquityChart({ curve, from }: { curve: BacktestResult["equity_curve"]; from?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const data = useMemo(() => {
    const pts = from ? curve.filter((p) => p.date >= from) : curve;
    if (!pts.length) return [];
    // Shift the selected period so it starts at the initial capital (P&L is additive, not compounded).
    const shift = pts[0]!.equity - curve[0]!.equity;
    return pts.map((p) => ({ time: p.date, value: p.equity - shift }));
  }, [curve, from]);

  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "rgba(255,255,255,0.5)", fontSize: 11 },
      grid: { vertLines: { color: "rgba(255,255,255,0.04)" }, horzLines: { color: "rgba(255,255,255,0.04)" } },
      rightPriceScale: { borderColor: "rgba(255,255,255,0.1)" },
      timeScale: { borderColor: "rgba(255,255,255,0.1)" },
      handleScroll: false,
      handleScale: false,
    });
    const series = chart.addSeries(AreaSeries, {
      lineColor: "#f0b90b",
      topColor: "rgba(240,185,11,0.35)",
      bottomColor: "rgba(240,185,11,0.02)",
      lineWidth: 2,
      priceFormat: { type: "custom", formatter: (v: number) => `$${(v / 1000).toFixed(0)}k` },
    });
    series.setData(data);
    chart.timeScale().fitContent();
    chartRef.current = chart;
    return () => chart.remove();
  }, [data]);

  return <div ref={ref} className="h-64 w-full px-2 pt-2" />;
}

function YearStrip({ yearly }: { yearly: BacktestResult["yearly"] }) {
  const recent = yearly.slice(-30);
  return (
    <div className="border-t border-white/10 px-4 py-3">
      <div className="mb-1.5 text-[10px] uppercase tracking-wider text-white/40">Calendar-year returns (% of capital)</div>
      <div className="flex flex-wrap gap-1">
        {recent.map((y) => {
          const v = y.return_pct;
          const a = Math.min(1, Math.abs(v) / 40);
          return (
            <div
              key={y.year}
              title={`${y.year}: ${fx(v, 1, "%")}`}
              className="w-12 rounded-md px-1 py-1 text-center"
              style={{ background: v >= 0 ? `rgba(52,211,153,${0.12 + a * 0.5})` : `rgba(251,113,133,${0.12 + a * 0.5})` }}
            >
              <div className="font-mono text-[9px] text-white/60">{y.year}</div>
              <div className="font-mono text-[11px] text-white">{v >= 0 ? "+" : ""}{fx(v, 0)}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
