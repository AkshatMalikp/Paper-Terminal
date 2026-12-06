import { connection } from "next/server";
import { Suspense } from "react";
import { NewsCard } from "@/components/market/news-card";
import { StockCard } from "@/components/market/stock-card";
import { TickerSearch } from "@/components/market/ticker-search";
import { AppShell } from "@/components/shell/app-shell";
import { getTopTickers } from "@/lib/market";
import { getNews } from "@/lib/news";

export default function Home() {
  return (
    <AppShell>
      <div className="space-y-3">
        <div className="glass relative flex flex-wrap items-center justify-between gap-3 overflow-hidden rounded-2xl px-5 py-4">
          <div className="pointer-events-none absolute -left-10 -top-16 h-40 w-72 rounded-full bg-amber-400/10 blur-3xl" />
          <div className="relative">
            <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
              Trade the market. <span className="text-accent">Risk nothing.</span>
            </h1>
            <p className="text-sm text-white/50">Live US stock data, real charts and $100,000 in paper cash to practise with.</p>
          </div>
          <div className="relative w-full sm:w-96 lg:hidden">
            <TickerSearch size="sm" />
          </div>
        </div>

        <Suspense fallback={<StocksSkeleton />}>
          <StocksSection />
        </Suspense>

        <Suspense fallback={<NewsSkeleton />}>
          <NewsSection />
        </Suspense>
      </div>
    </AppShell>
  );
}

function SectionHeader({ title, subtitle, badge, live }: { title: string; subtitle: string; badge: string; live: boolean }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="text-lg font-semibold text-white">{title}</h2>
        <p className="text-sm text-white/45">{subtitle}</p>
      </div>
      <span
        className={`flex items-center gap-2 rounded-full px-3 py-1 text-xs ${
          live ? "bg-emerald-400/10 text-emerald-300" : "bg-amber-400/10 text-amber-200"
        }`}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${live ? "animate-pulse bg-emerald-400" : "bg-amber-300"}`} />
        {badge}
      </span>
    </div>
  );
}

async function StocksSection() {
  await connection(); // fresh data on every request
  const { source, items } = await getTopTickers();
  const live = source === "alpaca";

  return (
    <section className="pt-2">
      <SectionHeader
        title="Most active today"
        subtitle="Top 10 US stocks by volume"
        live={live}
        badge={live ? "Live · Alpaca IEX" : "Sample prices · add Alpaca keys for live data"}
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {items.map((t, i) => (
          <StockCard key={t.symbol} t={t} rank={i + 1} />
        ))}
      </div>
    </section>
  );
}

async function NewsSection() {
  await connection();
  const { source, items, now } = await getNews(12);

  return (
    <section id="news" className="scroll-mt-24 pt-2">
      <SectionHeader
        title="Market news"
        subtitle="The latest financial headlines. Click a card to read the full story."
        live={source !== "none"}
        badge={source === "alpaca" ? "Alpaca News" : source === "rss" ? "MarketWatch · CNBC · Investing.com" : "Unavailable"}
      />
      {items.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {items.map((n) => (
            <NewsCard key={n.id} item={n} now={now} />
          ))}
        </div>
      ) : (
        <div className="glass rounded-2xl p-8 text-center text-white/50">
          Couldn&apos;t load news right now. Check your connection and refresh.
        </div>
      )}
    </section>
  );
}

function StocksSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 pt-10 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} className="glass h-44 animate-pulse rounded-2xl" />
      ))}
    </div>
  );
}

function NewsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 pt-10 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="glass aspect-square animate-pulse rounded-2xl" />
      ))}
    </div>
  );
}
