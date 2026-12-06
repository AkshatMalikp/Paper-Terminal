import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { compact, signedPct, usd } from "@/components/market/format";
import { NewsCard } from "@/components/market/news-card";
import { Sparkline } from "@/components/market/sparkline";
import { AppShell } from "@/components/shell/app-shell";
import { CancelButton } from "@/components/trading/cancel-button";
import { getTopTickers } from "@/lib/market";
import { getNews } from "@/lib/news";
import { isMarketOpen } from "@/lib/prices";
import { requireSession } from "@/lib/session";
import { getPortfolio, type Portfolio } from "@/lib/trading";

export const metadata: Metadata = { title: "Dashboard · Paper Terminal" };

const tone = (v: number) => (v >= 0 ? "text-emerald-300" : "text-rose-300");
const signedUsd = (v: number) => `${v >= 0 ? "+" : "−"}${usd(Math.abs(v))}`;

export default function DashboardPage() {
  return (
    <AppShell>
      <div className="space-y-3">
        <Suspense fallback={<div className="glass h-56 animate-pulse rounded-2xl" />}>
          <AccountOverview />
        </Suspense>
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_380px]">
          <Suspense fallback={<div className="glass h-96 animate-pulse rounded-2xl" />}>
            <MostActive />
          </Suspense>
          <Suspense fallback={<div className="glass h-96 animate-pulse rounded-2xl" />}>
            <NewsColumn />
          </Suspense>
        </div>
      </div>
    </AppShell>
  );
}

// ---------- account ----------

async function AccountOverview() {
  const { user } = await requireSession();
  await connection();
  const [p, open] = await Promise.all([getPortfolio(user.id), isMarketOpen()]);
  const firstName = user.name.split(/\s+/)[0] || "trader";
  const openOrders = p.history.filter((o) => o.status === "open");

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Welcome back, {firstName}</h1>
          <p className="mt-1 flex items-center gap-2 text-white/50">
            <span className={`h-1.5 w-1.5 rounded-full ${open ? "animate-pulse bg-emerald-400" : "bg-white/40"}`} />
            {open ? "Market is open" : "Market is closed. Market orders fill at the last price."}
          </p>
        </div>
      </div>

      <section className="grid gap-3 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div className="glass relative overflow-hidden rounded-2xl p-4">
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-amber-400/10 blur-3xl" />
          <div className="text-[11px] uppercase tracking-wider text-white/45">Total equity</div>
          <div className="mt-1 font-mono text-4xl text-white">{usd(p.summary.equity)}</div>
          <div className={`mt-2 font-mono text-sm ${tone(p.summary.totalReturn)}`}>
            {signedUsd(p.summary.totalReturn)} ({signedPct(p.summary.totalReturnPct)}) all time
          </div>
          <div className={`font-mono text-sm ${tone(p.summary.dayChange)}`}>{signedUsd(p.summary.dayChange)} today</div>
        </div>
        <Tile label="Buying power" value={usd(p.account.cash)} sub="Cash available" />
        <Tile label="Unrealized P&L" value={signedUsd(p.summary.unrealized)} valueClass={tone(p.summary.unrealized)} sub="On open positions" />
        <Tile label="Realized P&L" value={signedUsd(p.summary.realized)} valueClass={tone(p.summary.realized)} sub="From sold shares" />
      </section>

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Holdings p={p} />
        <OpenOrders orders={openOrders} />
      </div>
    </>
  );
}

function Tile({ label, value, sub, valueClass = "text-white" }: { label: string; value: string; sub: string; valueClass?: string }) {
  return (
    <div className="glass rounded-2xl p-4">
      <div className="text-[11px] uppercase tracking-wider text-white/45">{label}</div>
      <div className={`mt-1 font-mono text-2xl ${valueClass}`}>{value}</div>
      <div className="mt-1 text-xs text-white/40">{sub}</div>
    </div>
  );
}

function PanelHeader({ title, href, linkText }: { title: string; href?: string; linkText?: string }) {
  return (
    <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
      <h2 className="font-semibold text-white">{title}</h2>
      {href && (
        <Link href={href} className="text-xs text-accent hover:underline">
          {linkText}
        </Link>
      )}
    </div>
  );
}

function Holdings({ p }: { p: Portfolio }) {
  const top = p.holdings.slice(0, 6);
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <PanelHeader title="Your positions" href="/portfolio" linkText="Full portfolio →" />
      {top.length === 0 ? (
        <div className="p-8 text-center">
          <p className="text-white/55">No positions yet. Your $100,000 is ready to trade.</p>
          <div className="mt-4 flex justify-center gap-2">
            {["AAPL", "NVDA", "TSLA", "SPY"].map((s) => (
              <Link key={s} href={`/ticker/${s}`} className="glass rounded-full px-3 py-1 font-mono text-sm text-accent hover:bg-white/10">
                Trade {s}
              </Link>
            ))}
          </div>
        </div>
      ) : (
        <ul className="divide-y divide-white/5">
          {top.map((h) => (
            <li key={h.symbol}>
              <Link href={`/ticker/${h.symbol}`} className="grid grid-cols-[5rem_1fr_auto] items-center gap-4 px-5 py-3 transition hover:bg-white/[0.04]">
                <div>
                  <div className="font-mono font-semibold text-accent">{h.symbol}</div>
                  <div className="text-xs text-white/40">{h.qty.toLocaleString("en-US")} sh</div>
                </div>
                <div className="text-sm text-white/50">
                  avg {usd(h.avgCost)} · last {h.last === null ? "—" : usd(h.last)}
                </div>
                <div className="text-right font-mono">
                  <div className="text-white">{usd(h.marketValue)}</div>
                  <div className={`text-xs ${tone(h.unrealized)}`}>
                    {signedUsd(h.unrealized)} ({signedPct(h.unrealizedPct)})
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function OpenOrders({ orders }: { orders: Portfolio["history"] }) {
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <PanelHeader title="Open orders" />
      {orders.length === 0 ? (
        <p className="p-8 text-center text-sm text-white/45">No open orders. Limit orders that are waiting show up here.</p>
      ) : (
        <ul className="divide-y divide-white/5">
          {orders.map((o) => (
            <li key={o.id} className="flex items-center justify-between px-5 py-3 text-sm">
              <span className="font-mono">
                <span className={o.side === "buy" ? "text-emerald-300" : "text-rose-300"}>{o.side.toUpperCase()}</span>{" "}
                <span className="text-white/85">
                  {o.qty} {o.symbol}
                </span>
                <span className="block text-xs text-white/45">limit {o.limitPrice === null ? "—" : usd(o.limitPrice)}</span>
              </span>
              <CancelButton orderId={o.id} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- market ----------

async function MostActive() {
  await connection();
  const { source, items } = await getTopTickers();
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <PanelHeader title="Most active today" href="/" linkText={source === "alpaca" ? "Live · Alpaca IEX" : "Sample prices"} />
      <ul className="divide-y divide-white/5">
        {items.map((t) => {
          const up = t.change >= 0;
          return (
            <li key={t.symbol}>
              <Link href={`/ticker/${t.symbol}`} className="grid grid-cols-[5rem_1fr_7rem_6rem] items-center gap-4 px-5 py-2.5 transition hover:bg-white/[0.04]">
                <div>
                  <div className="font-mono font-semibold text-white">{t.symbol}</div>
                  <div className="truncate text-[11px] text-white/40">vol {compact(t.volume)}</div>
                </div>
                <div className="hidden min-w-0 truncate text-sm text-white/50 sm:block">{t.name ?? ""}</div>
                <div className="h-8">
                  <Sparkline values={t.spark ?? []} up={up} id={`dash-${t.symbol}`} />
                </div>
                <div className="text-right font-mono">
                  <div className="text-sm text-white/90">{usd(t.price)}</div>
                  <div className={`text-xs ${up ? "text-emerald-300" : "text-rose-300"}`}>{signedPct(t.changePct)}</div>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

async function NewsColumn() {
  await connection();
  const { items, now } = await getNews(4);
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <h2 className="font-semibold text-white">Latest news</h2>
        <Link href="/#news" className="text-xs text-accent hover:underline">
          More news →
        </Link>
      </div>
      {items.length === 0 ? (
        <div className="glass rounded-2xl p-6 text-center text-sm text-white/45">News is unavailable right now.</div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {items.map((n) => (
            <NewsCard key={n.id} item={n} now={now} />
          ))}
        </div>
      )}
    </section>
  );
}
