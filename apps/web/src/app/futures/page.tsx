import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { FuturesAccountStrip, FuturesPositionsTable, MarginCallBanner } from "@/components/futures/futures-panels";
import { changeColor, compact, signedPct, usd } from "@/components/market/format";
import { Sparkline } from "@/components/market/sparkline";
import { AppShell } from "@/components/shell/app-shell";
import { CATEGORIES, CONTRACTS, formatPrice, frontMonth } from "@/lib/futures/contracts";
import { getFuturesQuotes } from "@/lib/futures/data";
import { getFuturesAccount } from "@/lib/futures/engine";
import { getSession } from "@/lib/session";

export const metadata = { title: "Futures · Paper Terminal" };

export default function FuturesPage() {
  return (
    <AppShell>
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-2xl font-semibold text-white">Futures</h1>
            <p className="text-sm text-white/50">Paper-trade index, energy, metals, agriculture, rates and FX futures with real leverage and daily settlement.</p>
          </div>
        </div>
        <Suspense fallback={null}>
          <AccountSection />
        </Suspense>
        <Suspense fallback={<div className="glass h-[600px] animate-pulse rounded-2xl" />}>
          <Board />
        </Suspense>
      </div>
    </AppShell>
  );
}

async function AccountSection() {
  await connection();
  const session = await getSession();
  if (!session) {
    return (
      <div className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm">
        <span className="text-white/60">Sign in to trade futures with your $100,000 paper account.</span>
        <Link href="/sign-in?next=/futures" className="rounded-xl bg-amber-400 px-4 py-1.5 font-semibold text-black">
          Sign in
        </Link>
      </div>
    );
  }
  const f = await getFuturesAccount(session.user.id);
  return (
    <>
      <MarginCallBanner alert={f.alert} />
      <FuturesAccountStrip f={f} />
      {f.holdings.length > 0 && <FuturesPositionsTable f={f} />}
    </>
  );
}

async function Board() {
  await connection();
  const quotes = await getFuturesQuotes();
  const anyProxy = Object.values(quotes).some((q) => q.source === "proxy");
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
        <h2 className="font-semibold text-white">Contracts</h2>
        <span className={`rounded-full px-3 py-1 text-[11px] ${anyProxy ? "bg-amber-400/10 text-amber-200" : "bg-emerald-400/10 text-emerald-300"}`}>
          {anyProxy ? "Some prices simulated from ETF proxies" : "Yahoo Finance · delayed ~10 min · continuous front month"}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-sm">
          <thead className="text-left text-[11px] uppercase tracking-wider text-white/40">
            <tr>
              <th className="px-4 py-2 font-medium">Contract</th>
              <th className="px-4 py-2 font-medium">Front month</th>
              <th className="px-4 py-2 text-right font-medium">Last</th>
              <th className="px-4 py-2 text-right font-medium">Change</th>
              <th className="w-36 px-4 py-2 font-medium">Today</th>
              <th className="px-4 py-2 text-right font-medium">Day range</th>
              <th className="px-4 py-2 text-right font-medium">Volume</th>
              <th className="px-4 py-2 text-right font-medium">Notional</th>
              <th className="px-4 py-2 text-right font-medium">Margin</th>
              <th className="px-4 py-2 text-right font-medium">Leverage</th>
            </tr>
          </thead>
          {CATEGORIES.map((cat) => (
            <tbody key={cat} className="divide-y divide-white/[0.05]">
              <tr>
                <td colSpan={10} className="bg-white/[0.03] px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/40">
                  {cat}
                </td>
              </tr>
              {CONTRACTS.filter((c) => c.category === cat).map((c) => {
                const q = quotes[c.symbol];
                const fm = frontMonth(c);
                const notional = q ? q.price * c.multiplier : null;
                return (
                  <tr key={c.symbol} className="group transition hover:bg-white/[0.04]">
                    <td className="px-4 py-2">
                      <Link href={`/futures/${c.symbol}`} className="flex items-center gap-2">
                        <span className="w-12 font-mono font-semibold text-accent group-hover:underline">{c.symbol}</span>
                        <span className="whitespace-nowrap text-white/75">{c.name}</span>
                        {c.micro && <span className="rounded bg-white/10 px-1.5 text-[10px] text-white/50">micro</span>}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 font-mono text-xs text-white/50">
                      {fm.code} <span className="text-white/30">{fm.label}</span>
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-white">
                      {q ? formatPrice(c, q.price) : "–"}
                      {q?.source === "proxy" && <span className="ml-1 text-[10px] text-amber-300">sim</span>}
                    </td>
                    <td className={`px-4 py-2 text-right font-mono ${changeColor(q?.change ?? 0)}`}>{q ? signedPct(q.changePct) : "–"}</td>
                    <td className="px-4 py-1">
                      {q && q.spark.length > 1 ? <Sparkline values={q.spark} up={q.change >= 0} id={`fut-${c.symbol}`} className="h-7" /> : null}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-xs text-white/50">
                      {q?.low != null && q.high != null ? `${formatPrice(c, q.low)} – ${formatPrice(c, q.high)}` : "–"}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-xs text-white/50">{q?.volume ? compact(q.volume) : "–"}</td>
                    <td className="px-4 py-2 text-right font-mono text-white/70">{notional ? usd(notional) : "–"}</td>
                    <td className="px-4 py-2 text-right font-mono text-white/70">{usd(c.initialMargin)}</td>
                    <td className="px-4 py-2 text-right font-mono text-white/50">{notional ? `${(notional / c.initialMargin).toFixed(0)}×` : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}
