import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { changeColor, compact, signedPct, usd } from "@/components/market/format";
import { MarketList } from "@/components/market/market-list";
import { AdvancedChart } from "@/components/market/advanced-chart";
import { AppShell } from "@/components/shell/app-shell";
import { StockTabs } from "@/components/market/stock-tabs";
import { getBars, getTicker, getTopTickers } from "@/lib/market";
import { getStockDetails } from "@/lib/stock-details";
import { OrderTicket } from "@/components/trading/order-ticket";
import { isMarketOpen } from "@/lib/prices";
import { getSession } from "@/lib/session";
import { getTradingContext } from "@/lib/trading";

export default function TickerPage({ params }: PageProps<"/ticker/[symbol]">) {
  // Wide screens: market list | chart + tabs | ticket. Laptop: chart + tabs | ticket + list. Mobile: stacked.
  return (
    <AppShell>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[260px_minmax(0,1fr)_340px]">
        <aside className="hidden 2xl:block">
          <div className="sticky top-[4.25rem]">
            <Suspense fallback={<div className="glass h-[640px] animate-pulse rounded-2xl" />}>
              <SideMarkets params={params} />
            </Suspense>
          </div>
        </aside>
        <div className="min-w-0 space-y-3">
          <Suspense fallback={<div className="glass h-[600px] animate-pulse rounded-2xl" />}>
            <TickerDetail params={params} />
          </Suspense>
          <Suspense fallback={<div className="glass h-80 animate-pulse rounded-2xl" />}>
            <TickerTabs params={params} />
          </Suspense>
        </div>
        <aside className="space-y-3 lg:sticky lg:top-[4.25rem] lg:self-start">
          <Suspense fallback={<div className="glass h-[520px] animate-pulse rounded-2xl" />}>
            <TradePanel params={params} />
          </Suspense>
          <div className="2xl:hidden">
            <Suspense fallback={<div className="glass h-96 animate-pulse rounded-2xl" />}>
              <SideMarkets params={params} />
            </Suspense>
          </div>
        </aside>
      </div>
    </AppShell>
  );
}

async function SideMarkets({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  await connection();
  const { items } = await getTopTickers();
  return <MarketList items={items} active={decodeURIComponent(symbol).toUpperCase()} />;
}

async function TickerDetail({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  await connection(); // live quote on every request (also lets the data layer read the clock)
  const sym = decodeURIComponent(symbol).toUpperCase();
  const [data, chart] = await Promise.all([getTicker(sym), getBars(sym, "3M")]);
  if (!data || !chart) notFound();
  const { summary: t, source } = data;

  return (
    <section className="glass overflow-hidden rounded-2xl">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="font-mono text-2xl font-semibold text-white">{t.symbol}</h1>
            <span className="rounded-full bg-white/5 px-3 py-1 text-xs text-white/50">
              {source === "alpaca" ? "Live · Alpaca IEX" : "Sample data"}
            </span>
          </div>
          <p className="mt-1 text-white/55">{t.name ?? "US equity"}</p>
        </div>
        <div className="text-right">
          <div className="font-mono text-2xl text-white">{usd(t.price)}</div>
          <div className={`font-mono ${changeColor(t.change)}`}>
            {t.change >= 0 ? "+" : ""}
            {t.change.toFixed(2)} ({signedPct(t.changePct)}) · vol {compact(t.volume)}
          </div>
        </div>
      </div>
      <div className="h-[440px] lg:h-[calc(100vh-14rem)] lg:max-h-[640px] lg:min-h-[420px]">
        <AdvancedChart symbol={t.symbol} initialRange="3M" initialBars={chart.bars} initialSource={chart.source} />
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

async function TradePanel({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  await connection();
  const sym = decodeURIComponent(symbol).toUpperCase();
  const [ticker, session, marketOpen] = await Promise.all([getTicker(sym), getSession(), isMarketOpen()]);
  if (!ticker) return null;
  const ctx = session ? await getTradingContext(session.user.id, sym) : null;
  return <OrderTicket symbol={sym} price={ticker.summary.price} marketOpen={marketOpen} ctx={ctx} />;
}
