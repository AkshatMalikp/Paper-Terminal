import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { FuturesOrdersTable, MarginCallBanner } from "@/components/futures/futures-panels";
import { FuturesTicket } from "@/components/futures/futures-ticket";
import { AdvancedChart } from "@/components/market/advanced-chart";
import { changeColor, signedPct, usd } from "@/components/market/format";
import { AppShell } from "@/components/shell/app-shell";
import { CONTRACTS, formatPrice, frontMonth, getContract, tickValue } from "@/lib/futures/contracts";
import { getFuturesBars, getFuturesQuote, getFuturesQuotes } from "@/lib/futures/data";
import { getFuturesAccount } from "@/lib/futures/engine";
import { getSession } from "@/lib/session";

type Params = Promise<{ symbol: string }>;

export default function FuturesContractPage({ params }: PageProps<"/futures/[symbol]">) {
  return (
    <AppShell>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[240px_minmax(0,1fr)_340px]">
        <aside className="hidden 2xl:block">
          <div className="sticky top-[4.25rem]">
            <Suspense fallback={<div className="glass h-[640px] animate-pulse rounded-2xl" />}>
              <ContractList params={params} />
            </Suspense>
          </div>
        </aside>
        <div className="min-w-0 space-y-3">
          <Suspense fallback={<div className="glass h-[600px] animate-pulse rounded-2xl" />}>
            <ChartPanel params={params} />
          </Suspense>
          <Suspense fallback={<div className="glass h-40 animate-pulse rounded-2xl" />}>
            <Specs params={params} />
          </Suspense>
          <Suspense fallback={null}>
            <Orders params={params} />
          </Suspense>
        </div>
        <aside className="space-y-3 lg:sticky lg:top-[4.25rem] lg:self-start">
          <Suspense fallback={<div className="glass h-[560px] animate-pulse rounded-2xl" />}>
            <Ticket params={params} />
          </Suspense>
        </aside>
      </div>
    </AppShell>
  );
}

async function contractFrom(params: Params) {
  const { symbol } = await params;
  await connection();
  const c = getContract(decodeURIComponent(symbol));
  if (!c) notFound();
  return c;
}

async function ChartPanel({ params }: { params: Params }) {
  const c = await contractFrom(params);
  const [q, bars] = await Promise.all([getFuturesQuote(c.symbol), getFuturesBars(c.symbol, "3M")]);
  if (!bars) notFound();
  const fm = frontMonth(c);
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-2xl font-semibold text-white">{c.symbol}</h1>
            <span className="rounded-full bg-white/5 px-2.5 py-1 text-xs text-white/50">
              {c.exchange} · {fm.code} {fm.label}
            </span>
            <span className={`rounded-full px-2.5 py-1 text-xs ${q?.source === "proxy" ? "bg-amber-400/10 text-amber-200" : "bg-white/5 text-white/50"}`}>
              {q?.source === "proxy" ? `Simulated from ${c.proxy.etf}` : "Delayed · Yahoo Finance"}
            </span>
          </div>
          <p className="mt-1 text-white/55">{c.name} futures</p>
        </div>
        {q && (
          <div className="text-right">
            <div className="font-mono text-2xl text-white">{formatPrice(c, q.price)}</div>
            <div className={`font-mono text-sm ${changeColor(q.change)}`}>
              {q.change >= 0 ? "+" : ""}
              {formatPrice(c, q.change)} ({signedPct(q.changePct)}) · {usd(q.change * c.multiplier)} per contract
            </div>
          </div>
        )}
      </div>
      <div className="h-[440px] lg:h-[calc(100vh-14rem)] lg:max-h-[640px] lg:min-h-[420px]">
        <AdvancedChart
          symbol={c.symbol}
          initialRange="3M"
          initialBars={bars.bars}
          initialSource={bars.source}
          barsUrl="/api/futures/bars"
          decimals={c.decimals}
        />
      </div>
    </section>
  );
}

async function Specs({ params }: { params: Params }) {
  const c = await contractFrom(params);
  const q = await getFuturesQuote(c.symbol);
  const notional = q ? q.price * c.multiplier : null;
  const items: [string, string][] = [
    ["Exchange", c.exchange],
    ["Contract size", `${usd(c.multiplier)} × price`],
    ["Tick size", String(c.tick)],
    ["Tick value", usd(tickValue(c))],
    ["1 point move", usd(c.multiplier)],
    ["Notional (1 contract)", notional ? usd(notional) : "–"],
    ["Initial margin", usd(c.initialMargin)],
    ["Maintenance margin", usd(c.maintenanceMargin)],
    ["Leverage", notional ? `${(notional / c.initialMargin).toFixed(1)}×` : "–"],
    ["Listed months", c.months.split("").join(" ")],
    ["Fees (per side)", usd(c.fee)],
    ["ETF proxy", c.proxy.etf],
  ];
  return (
    <section className="glass rounded-2xl">
      <div className="border-b border-white/10 px-4 py-3">
        <h2 className="font-semibold text-white">Contract specs</h2>
      </div>
      <dl className="grid grid-cols-2 gap-px bg-white/[0.04] sm:grid-cols-3 xl:grid-cols-4">
        {items.map(([k, v]) => (
          <div key={k} className="bg-background/60 px-4 py-2.5">
            <dt className="text-[11px] uppercase tracking-wider text-white/40">{k}</dt>
            <dd className="mt-0.5 font-mono text-sm text-white/85">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="px-4 py-3 text-[11px] leading-relaxed text-white/35">
        Prices track the continuous front month, so there is no expiry or roll in this paper account. Margins are approximate CME
        figures. Real margins change with volatility.
      </p>
    </section>
  );
}

async function Orders({ params }: { params: Params }) {
  const c = await contractFrom(params);
  const session = await getSession();
  if (!session) return null;
  const f = await getFuturesAccount(session.user.id);
  return (
    <>
      <MarginCallBanner alert={f.alert} />
      <FuturesOrdersTable f={f} symbol={c.symbol} />
    </>
  );
}

async function Ticket({ params }: { params: Params }) {
  const c = await contractFrom(params);
  const [q, session] = await Promise.all([getFuturesQuote(c.symbol), getSession()]);
  if (!q) return <div className="glass rounded-2xl p-4 text-sm text-white/50">No price for {c.symbol} right now.</div>;
  let ctx = null;
  if (session) {
    const f = await getFuturesAccount(session.user.id);
    const h = f.holdings.find((x) => x.symbol === c.symbol);
    ctx = {
      available: f.available,
      netLiq: f.netLiq,
      position: h ? { qty: h.qty, avgPrice: h.avgPrice, openPnl: h.openPnl } : null,
      openOrders: f.orders
        .filter((o) => o.symbol === c.symbol && o.status === "open")
        .map((o) => ({ id: o.id, side: o.side, qty: o.qty, limitPrice: o.limitPrice ?? 0 })),
    };
  }
  return <FuturesTicket c={c} price={q.price} ctx={ctx} />;
}

async function ContractList({ params }: { params: Params }) {
  const c = await contractFrom(params);
  const quotes = await getFuturesQuotes();
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <div className="border-b border-white/10 px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.18em] text-white/60">Futures</div>
      <ul className="max-h-[calc(100vh-9rem)] divide-y divide-white/[0.05] overflow-y-auto">
        {CONTRACTS.map((x) => {
          const q = quotes[x.symbol];
          return (
            <li key={x.symbol}>
              <Link
                href={`/futures/${x.symbol}`}
                className={`flex items-center justify-between gap-2 px-4 py-2 ${x.symbol === c.symbol ? "bg-amber-400/10" : "hover:bg-white/[0.04]"}`}
              >
                <div className="min-w-0">
                  <div className={`font-mono text-sm font-semibold ${x.symbol === c.symbol ? "text-accent" : "text-white"}`}>{x.symbol}</div>
                  <div className="truncate text-[11px] text-white/40">{x.name}</div>
                </div>
                <div className="text-right">
                  <div className="font-mono text-sm text-white/90">{q ? formatPrice(x, q.price) : "–"}</div>
                  <div className={`font-mono text-[11px] ${changeColor(q?.change ?? 0)}`}>{q ? signedPct(q.changePct) : ""}</div>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
