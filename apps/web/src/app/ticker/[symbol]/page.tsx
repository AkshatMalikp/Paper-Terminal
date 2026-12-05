import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { changeColor, compact, signedPct, usd } from "@/components/market/format";
import { TickerSearch } from "@/components/market/ticker-search";
import { AdvancedChart } from "@/components/market/advanced-chart";
import { SiteHeader } from "@/components/site-header";
import { StockTabs } from "@/components/market/stock-tabs";
import { getBars, getTicker } from "@/lib/market";
import { getStockDetails } from "@/lib/stock-details";

export default function TickerPage({ params }: PageProps<"/ticker/[symbol]">) {
  return (
    <div className="relative min-h-screen px-4 pb-16 pt-3">
      <div className="aurora" aria-hidden />
      <SiteHeader />
      <main className="mx-auto mt-8 max-w-6xl space-y-6">
        <div className="max-w-xl">
          <TickerSearch />
        </div>
        <Suspense fallback={<div className="glass h-[520px] animate-pulse rounded-3xl" />}>
          <TickerDetail params={params} />
        </Suspense>
        <Suspense fallback={<div className="glass h-80 animate-pulse rounded-3xl" />}>
          <TickerTabs params={params} />
        </Suspense>
      </main>
    </div>
  );
}

async function TickerDetail({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  await connection(); // live quote on every request (also lets the data layer read the clock)
  const sym = decodeURIComponent(symbol).toUpperCase();
  const [data, chart] = await Promise.all([getTicker(sym), getBars(sym, "3M")]);
  if (!data || !chart) notFound();
  const { summary: t, source } = data;

  return (
    <section className="glass overflow-hidden rounded-3xl">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 px-6 py-5">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="font-mono text-3xl font-semibold text-white">{t.symbol}</h1>
            <span className="rounded-full bg-white/5 px-3 py-1 text-xs text-white/50">
              {source === "alpaca" ? "Live · Alpaca IEX" : "Sample data"}
            </span>
          </div>
          <p className="mt-1 text-white/55">{t.name ?? "US equity"}</p>
        </div>
        <div className="text-right">
          <div className="font-mono text-3xl text-white">{usd(t.price)}</div>
          <div className={`font-mono ${changeColor(t.change)}`}>
            {t.change >= 0 ? "+" : ""}
            {t.change.toFixed(2)} ({signedPct(t.changePct)}) · vol {compact(t.volume)}
          </div>
        </div>
      </div>
      <div className="h-[560px]">
        <AdvancedChart symbol={t.symbol} initialRange="3M" initialBars={chart.bars} initialSource={chart.source} />
      </div>
      <div className="flex items-center justify-end border-t border-white/10 px-6 py-4">
        <Link
          href="/dashboard"
          className="rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 px-4 py-2 text-sm font-semibold text-black hover:brightness-110"
        >
          Paper trade {t.symbol}
        </Link>
      </div>
    </section>
  );
}

async function TickerTabs({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  await connection();
  const details = await getStockDetails(decodeURIComponent(symbol));
  if (!details) return null; // the chart section above already shows not-found
  return <StockTabs d={details} />;
}
