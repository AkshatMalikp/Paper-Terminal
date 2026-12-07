"use client";

import { useState } from "react";
import type { StockDetails } from "@/lib/stock-details";
import { compact, signedPct, usd } from "./format";

const TABS = ["Overview", "Performance", "Technicals", "News", "Trades", "Dividends & splits"] as const;
type Tab = (typeof TABS)[number];

const nyDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";
const nyTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", second: "2-digit" });
const longDate = (iso: string) =>
  new Date(iso.length === 10 ? iso + "T12:00:00Z" : iso).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" });

function ago(iso: string, now: number) {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
}

const tone = (n: number | null | undefined) => (n == null ? "text-white/40" : n >= 0 ? "text-emerald-300" : "text-rose-300");

export function StockTabs({ d }: { d: StockDetails }) {
  const [tab, setTab] = useState<Tab>("Overview");
  const counts: Partial<Record<Tab, number>> = { News: d.news.length, Trades: d.trades.length };

  return (
    <section className="glass overflow-hidden rounded-2xl">
      <div className="flex gap-1 overflow-x-auto border-b border-white/10 px-3 pt-3" role="tablist">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`relative shrink-0 rounded-t-xl px-4 pb-3 pt-2 text-sm transition ${
              tab === t ? "text-white" : "text-white/45 hover:text-white/80"
            }`}
          >
            {t}
            {counts[t] ? <span className="ml-1.5 rounded-full bg-white/10 px-1.5 text-[10px] text-white/60">{counts[t]}</span> : null}
            {tab === t && (
              <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 shadow-[0_0_12px_rgb(240_185_11/0.6)]" />
            )}
          </button>
        ))}
      </div>
      <div className="p-4 lg:p-5" role="tabpanel">
        {tab === "Overview" && <Overview d={d} />}
        {tab === "Performance" && <Performance d={d} />}
        {tab === "Technicals" && <Technicals d={d} />}
        {tab === "News" && <News d={d} />}
        {tab === "Trades" && <Trades d={d} />}
        {tab === "Dividends & splits" && <Dividends d={d} />}
      </div>
    </section>
  );
}

// ---------- shared bits ----------

function Stat({ label, value, sub, className = "" }: { label: string; value: React.ReactNode; sub?: React.ReactNode; className?: string }) {
  return (
    <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-4">
      <div className="text-[11px] uppercase tracking-wider text-white/40">{label}</div>
      <div className={`mt-1 font-mono text-lg text-white/90 ${className}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-white/40">{sub}</div>}
    </div>
  );
}

function RangeBar({ label, low, high, value }: { label: string; low: number; high: number; value: number }) {
  const pos = high > low ? Math.min(100, Math.max(0, ((value - low) / (high - low)) * 100)) : 50;
  return (
    <div>
      <div className="mb-2 flex justify-between text-[11px] uppercase tracking-wider text-white/40">
        <span>{label}</span>
        <span className="normal-case tracking-normal text-white/50">{pos.toFixed(0)}% of range</span>
      </div>
      <div className="relative h-2 rounded-full bg-gradient-to-r from-rose-400/40 via-white/15 to-emerald-400/40">
        <span
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-background shadow-[0_0_10px_rgb(255_255_255/0.4)]"
          style={{ left: `${pos}%` }}
        />
      </div>
      <div className="mt-2 flex justify-between font-mono text-xs text-white/60">
        <span>{usd(low)}</span>
        <span>{usd(high)}</span>
      </div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-white/45">{children}</div>;
}

const needsKeys = "Add your Alpaca keys to .env to see this.";

// ---------- tabs ----------

function Overview({ d }: { d: StockDetails }) {
  const q = d.quote;
  if (!q) return <Empty>No quote available.</Empty>;
  const chg = q.last - q.prevClose;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Open" value={usd(q.open)} />
        <Stat label="Previous close" value={usd(q.prevClose)} sub={<span className={tone(chg)}>{signedPct((chg / q.prevClose) * 100)} today</span>} />
        <Stat label="Volume" value={compact(q.volume)} sub={d.stats ? `30-day avg ${compact(d.stats.avgVolume30)}` : undefined} />
        <Stat label="VWAP" value={q.vwap ? usd(q.vwap) : "—"} sub="Volume-weighted avg price" />
        <Stat label="Bid" value={q.bid ? usd(q.bid) : "—"} sub={q.bidSize ? `${q.bidSize} shares` : undefined} />
        <Stat label="Ask" value={q.ask ? usd(q.ask) : "—"} sub={q.askSize ? `${q.askSize} shares` : undefined} />
        <Stat label="Trades today" value={q.tradeCount ? compact(q.tradeCount) : "—"} sub={d.source === "alpaca" ? "On IEX" : undefined} />
        <Stat label="Volatility (30D)" value={d.stats?.volatility30 != null ? `${d.stats.volatility30.toFixed(1)}%` : "—"} sub="Annualised" />
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-5">
          <RangeBar label="Day range" low={q.low} high={q.high} value={q.last} />
        </div>
        {d.stats && (
          <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-5">
            <RangeBar label="52-week range" low={d.stats.low52} high={d.stats.high52} value={q.last} />
          </div>
        )}
      </div>
      {d.asset && (
        <div>
          <div className="mb-2 text-[11px] uppercase tracking-wider text-white/40">Trading info</div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="glass rounded-full px-3 py-1 text-white/80">{d.asset.exchange}</span>
            {(
              [
                ["Tradable", d.asset.tradable],
                ["Shortable", d.asset.shortable],
                ["Easy to borrow", d.asset.easyToBorrow],
                ["Marginable", d.asset.marginable],
                ["Fractional shares", d.asset.fractionable],
                ["Options listed", d.asset.hasOptions],
              ] as const
            ).map(([label, ok]) => (
              <span key={label} className={`rounded-full border px-3 py-1 ${ok ? "border-emerald-400/30 text-emerald-200" : "border-white/10 text-white/35 line-through"}`}>
                {ok ? "✓" : "✕"} {label}
              </span>
            ))}
          </div>
        </div>
      )}
      {q.updatedAt && <p className="text-xs text-white/35">Last trade {nyDateTime(q.updatedAt)}</p>}
    </div>
  );
}

function Performance({ d }: { d: StockDetails }) {
  const vals = d.performance.filter((p) => p.pct !== null);
  if (!vals.length) return <Empty>Not enough history yet.</Empty>;
  const max = Math.max(...vals.map((p) => Math.abs(p.pct!)), 1);
  return (
    <div className="space-y-3">
      {d.performance.map((p) => (
        <div key={p.label} className="grid grid-cols-[7rem_1fr_5.5rem] items-center gap-4">
          <span className="text-sm text-white/60">{p.label}</span>
          <div className="relative h-7 rounded-lg bg-white/[0.03]">
            <span className="absolute inset-y-0 left-1/2 w-px bg-white/15" />
            {p.pct !== null && (
              <span
                className={`absolute inset-y-1 rounded-md ${p.pct >= 0 ? "left-1/2 bg-emerald-400/50" : "right-1/2 bg-rose-400/50"}`}
                style={{ width: `${(Math.abs(p.pct) / max) * 50}%` }}
              />
            )}
          </div>
          <span className={`text-right font-mono text-sm ${tone(p.pct)}`}>{p.pct === null ? "—" : signedPct(p.pct)}</span>
        </div>
      ))}
      <p className="pt-2 text-xs text-white/35">Price change from the close on each start date to the latest price.</p>
    </div>
  );
}

function Technicals({ d }: { d: StockDetails }) {
  const t = d.technicals;
  const last = d.quote?.last;
  if (!t || last == null) return <Empty>Not enough history for indicators.</Empty>;
  const vsMa = (ma: number | null) => (ma ? ((last - ma) / ma) * 100 : null);
  const rsiLabel = t.rsi14 == null ? "" : t.rsi14 >= 70 ? "Overbought" : t.rsi14 <= 30 ? "Oversold" : "Neutral";
  return (
    <div className="space-y-6">
      <div
        className={`rounded-2xl border p-5 ${
          t.trend === "bullish" ? "border-emerald-400/30 bg-emerald-400/[0.06]" : "border-rose-400/30 bg-rose-400/[0.06]"
        }`}
      >
        <div className="text-[11px] uppercase tracking-wider text-white/45">Strategy signal · SMA 20/50 crossover</div>
        <div className={`mt-1 text-xl font-semibold ${t.trend === "bullish" ? "text-emerald-300" : "text-rose-300"}`}>
          {t.trend === "bullish" ? "Bullish: 20-day average is above the 50-day" : "Bearish: 20-day average is below the 50-day"}
        </div>
        {t.lastCross && (
          <div className="mt-1 text-sm text-white/55">
            Last {t.lastCross.type === "golden" ? "golden cross (buy signal)" : "death cross (sell signal)"} on {longDate(t.lastCross.date)}
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(
          [
            ["SMA 20", t.sma20],
            ["SMA 50", t.sma50],
            ["SMA 200", t.sma200],
          ] as const
        ).map(([label, ma]) => (
          <Stat
            key={label}
            label={label}
            value={ma ? usd(ma) : "—"}
            sub={ma ? <span className={tone(vsMa(ma))}>Price {signedPct(vsMa(ma)!)} vs average</span> : "Not enough history"}
          />
        ))}
        <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-4">
          <div className="text-[11px] uppercase tracking-wider text-white/40">RSI 14</div>
          <div className="mt-1 font-mono text-lg text-white/90">{t.rsi14?.toFixed(1) ?? "—"}</div>
          {t.rsi14 != null && (
            <>
              <div className="relative mt-2 h-1.5 rounded-full bg-gradient-to-r from-emerald-400/50 via-white/15 to-rose-400/50">
                <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white" style={{ left: `${t.rsi14}%` }} />
              </div>
              <div className="mt-1 text-xs text-white/40">{rsiLabel}</div>
            </>
          )}
        </div>
      </div>
      <p className="text-xs text-white/35">Computed from daily closes. For learning, not financial advice.</p>
    </div>
  );
}

function News({ d }: { d: StockDetails }) {
  if (d.source !== "alpaca") return <Empty>{needsKeys}</Empty>;
  if (!d.news.length) return <Empty>No recent news for {d.symbol}.</Empty>;
  return (
    <ul className="divide-y divide-white/5">
      {d.news.map((n) => (
        <li key={n.id}>
          <a href={n.url} target="_blank" rel="noopener noreferrer" className="group block rounded-xl px-3 py-4 transition hover:bg-white/[0.04]">
            <div className="flex items-center gap-2 text-xs text-white/40">
              <span className="text-white/60">{n.source}</span>·<span>{ago(n.createdAt, d.now)}</span>
            </div>
            <div className="mt-1 font-medium text-white group-hover:text-accent">{n.headline} <span className="opacity-0 group-hover:opacity-100">↗</span></div>
            {n.summary && <p className="mt-1 line-clamp-2 text-sm text-white/50">{n.summary}</p>}
          </a>
        </li>
      ))}
    </ul>
  );
}

function Trades({ d }: { d: StockDetails }) {
  if (d.source !== "alpaca") return <Empty>{needsKeys}</Empty>;
  if (!d.trades.length) return <Empty>No trades in the latest session.</Empty>;
  return (
    <div>
      <div className="max-h-[420px] overflow-y-auto rounded-2xl border border-white/8">
        <table className="w-full font-mono text-sm">
          <thead className="sticky top-0 bg-background/90 text-left text-[11px] uppercase tracking-wider text-white/40 backdrop-blur">
            <tr>
              <th className="px-4 py-2 font-medium">Time (ET)</th>
              <th className="px-4 py-2 text-right font-medium">Price</th>
              <th className="px-4 py-2 text-right font-medium">Shares</th>
              <th className="px-4 py-2 text-right font-medium">Venue</th>
            </tr>
          </thead>
          <tbody>
            {d.trades.map((t, i) => {
              const prev = d.trades[i + 1]?.price;
              const dir = prev === undefined || t.price === prev ? "text-white/80" : t.price > prev ? "text-emerald-300" : "text-rose-300";
              return (
                <tr key={`${t.time}-${i}`} className="border-t border-white/5">
                  <td className="px-4 py-1.5 text-white/55">{nyTime(t.time)}</td>
                  <td className={`px-4 py-1.5 text-right ${dir}`}>{usd(t.price)}</td>
                  <td className="px-4 py-1.5 text-right text-white/70">{t.size.toLocaleString("en-US")}</td>
                  <td className="px-4 py-1.5 text-right text-white/45">{t.exchange}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-white/35">The 50 most recent trades in the latest session (time and sales).</p>
    </div>
  );
}

function Dividends({ d }: { d: StockDetails }) {
  if (d.source !== "alpaca") return <Empty>{needsKeys}</Empty>;
  if (!d.dividends.length && !d.splits.length) return <Empty>{d.symbol} has paid no dividends and had no splits in the last 5 years.</Empty>;
  const yearAgo = d.now - 365 * 86_400_000;
  const ttm = d.dividends.filter((x) => Date.parse(x.exDate) >= yearAgo && !x.special).reduce((a, x) => a + x.amount, 0);
  const yieldPct = d.quote && ttm ? (ttm / d.quote.last) * 100 : null;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Dividends (12 months)" value={ttm ? usd(ttm) : "—"} sub="Per share" />
        <Stat label="Dividend yield" value={yieldPct ? `${yieldPct.toFixed(2)}%` : "—"} sub="Trailing 12 months" />
        <Stat label="Latest dividend" value={d.dividends[0] ? usd(d.dividends[0].amount) : "—"} sub={d.dividends[0] ? `Ex-date ${longDate(d.dividends[0].exDate)}` : undefined} />
        <Stat label="Splits (5 years)" value={d.splits.length} />
      </div>
      {d.splits.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {d.splits.map((s) => (
            <span key={s.exDate} className="glass rounded-full px-3 py-1 text-xs text-white/80">
              {s.to}-for-{s.from} {s.kind} split · {longDate(s.exDate)}
            </span>
          ))}
        </div>
      )}
      {d.dividends.length > 0 && (
        <div className="max-h-[360px] overflow-y-auto rounded-2xl border border-white/8">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-background/90 text-left text-[11px] uppercase tracking-wider text-white/40 backdrop-blur">
              <tr>
                <th className="px-4 py-2 font-medium">Ex-date</th>
                <th className="px-4 py-2 font-medium">Paid</th>
                <th className="px-4 py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {d.dividends.map((x) => (
                <tr key={x.exDate + x.amount} className="border-t border-white/5">
                  <td className="px-4 py-2 text-white/75">{longDate(x.exDate)}</td>
                  <td className="px-4 py-2 text-white/50">{x.payDate ? longDate(x.payDate) : "—"}</td>
                  <td className="px-4 py-2 text-right font-mono text-white/85">
                    {usd(x.amount)}
                    {x.special && <span className="ml-2 rounded bg-amber-400/15 px-1.5 text-[10px] text-amber-200">special</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
