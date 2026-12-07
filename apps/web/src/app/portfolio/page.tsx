import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { signedPct, usd } from "@/components/market/format";
import { AppShell } from "@/components/shell/app-shell";
import { FuturesAccountStrip, FuturesOrdersTable, FuturesPositionsTable, MarginCallBanner, SettlementsTable } from "@/components/futures/futures-panels";
import { CancelButton } from "@/components/trading/cancel-button";
import { requireSession } from "@/lib/session";
import { getPortfolio, type Portfolio } from "@/lib/trading";

export const metadata: Metadata = { title: "My portfolio · Paper Terminal" };

const ALLOC_COLORS = ["#fbbf24", "#34d399", "#60a5fa", "#a78bfa", "#f472b6", "#22d3ee", "#fb923c", "#a3e635"];

const tone = (v: number) => (v >= 0 ? "text-emerald-300" : "text-rose-300");
const signedUsd = (v: number) => `${v >= 0 ? "+" : "−"}${usd(Math.abs(v))}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function PortfolioPage() {
  return (
    <AppShell>
      <div className="space-y-3">
        <Suspense fallback={<div className="glass h-96 animate-pulse rounded-2xl" />}>
          <PortfolioContent />
        </Suspense>
      </div>
    </AppShell>
  );
}

async function PortfolioContent() {
  const { user } = await requireSession();
  await connection();
  const p = await getPortfolio(user.id);
  const open = p.history.filter((o) => o.status === "open");

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">My portfolio</h1>
          <p className="text-white/50">Paper account · started with {usd(p.account.starting)}</p>
        </div>
      </div>

      <MarginCallBanner alert={p.futures.alert} />
      <Summary p={p} />
      <Holdings p={p} />
      {open.length > 0 && <OpenOrders orders={open} />}

      {/* futures */}
      <div className="flex items-end justify-between pt-3">
        <h2 className="text-lg font-semibold text-white">Futures</h2>
        <Link href="/futures" className="text-xs text-accent hover:underline">
          Futures board →
        </Link>
      </div>
      <FuturesAccountStrip f={p.futures} />
      <FuturesPositionsTable f={p.futures} />
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <FuturesOrdersTable f={p.futures} />
        <SettlementsTable f={p.futures} />
      </div>

      <History orders={p.history.filter((o) => o.status !== "open")} />
    </>
  );
}

function Card({ label, value, sub, className = "" }: { label: string; value: string; sub?: React.ReactNode; className?: string }) {
  return (
    <div className="glass rounded-2xl p-5">
      <div className="text-[11px] uppercase tracking-wider text-white/45">{label}</div>
      <div className={`mt-1 font-mono text-2xl text-white ${className}`}>{value}</div>
      {sub && <div className="mt-1 text-xs text-white/45">{sub}</div>}
    </div>
  );
}

function Summary({ p }: { p: Portfolio }) {
  const s = p.summary;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <div className="glass col-span-2 rounded-2xl p-5 lg:col-span-1 lg:row-span-1">
        <div className="text-[11px] uppercase tracking-wider text-white/45">Total equity</div>
        <div className="mt-1 font-mono text-3xl text-white">{usd(s.equity)}</div>
        <div className={`mt-1 font-mono text-sm ${tone(s.totalReturn)}`}>
          {signedUsd(s.totalReturn)} ({signedPct(s.totalReturnPct)}) all time
        </div>
      </div>
      <Card label="Cash" value={usd(p.account.cash)} sub={`${((p.account.cash / (s.equity || 1)) * 100).toFixed(0)}% of equity`} />
      <Card label="Invested" value={usd(s.invested)} sub={`${p.holdings.length} position${p.holdings.length === 1 ? "" : "s"}`} />
      <Card label="Unrealized P&L" value={signedUsd(s.unrealized)} className={tone(s.unrealized)} sub={<span className={tone(s.dayChange)}>{signedUsd(s.dayChange)} today</span>} />
      <Card label="Realized P&L" value={signedUsd(s.realized)} className={tone(s.realized)} sub="From closed shares" />
    </div>
  );
}

function Holdings({ p }: { p: Portfolio }) {
  const total = p.summary.equity || 1;
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <h2 className="font-semibold text-white">Holdings</h2>
        {/* allocation strip */}
        <div className="flex h-2 w-48 overflow-hidden rounded-full bg-white/10" title="Allocation (cash in grey)">
          {p.holdings.map((h, i) => (
            <span key={h.symbol} style={{ width: `${(h.marketValue / total) * 100}%`, background: ALLOC_COLORS[i % ALLOC_COLORS.length] }} />
          ))}
        </div>
      </div>
      {p.holdings.length === 0 ? (
        <div className="p-10 text-center">
          <p className="text-white/55">You don&apos;t own any stocks yet.</p>
          <p className="mt-1 text-sm text-white/40">Search for a ticker above, or start with a popular one.</p>
          <div className="mt-4 flex justify-center gap-2">
            {["AAPL", "NVDA", "TSLA", "SPY"].map((s) => (
              <Link key={s} href={`/ticker/${s}`} className="glass rounded-full px-3 py-1 font-mono text-sm text-accent hover:bg-white/10">
                {s}
              </Link>
            ))}
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-white/40">
              <tr>
                <th className="px-6 py-3 font-medium">Symbol</th>
                <th className="px-3 py-3 text-right font-medium">Shares</th>
                <th className="px-3 py-3 text-right font-medium">Avg cost</th>
                <th className="px-3 py-3 text-right font-medium">Last</th>
                <th className="px-3 py-3 text-right font-medium">Market value</th>
                <th className="px-3 py-3 text-right font-medium">Today</th>
                <th className="px-3 py-3 text-right font-medium">Unrealized P&L</th>
                <th className="px-6 py-3 text-right font-medium">Allocation</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {p.holdings.map((h, i) => (
                <tr key={h.symbol} className="border-t border-white/5 hover:bg-white/[0.03]">
                  <td className="px-6 py-3">
                    <Link href={`/ticker/${h.symbol}`} className="flex items-center gap-2 font-semibold text-accent hover:underline">
                      <span className="h-2 w-2 rounded-full" style={{ background: ALLOC_COLORS[i % ALLOC_COLORS.length] }} />
                      {h.symbol}
                    </Link>
                  </td>
                  <td className="px-3 py-3 text-right text-white/85">{h.qty.toLocaleString("en-US")}</td>
                  <td className="px-3 py-3 text-right text-white/60">{usd(h.avgCost)}</td>
                  <td className="px-3 py-3 text-right text-white/85">{h.last === null ? "—" : usd(h.last)}</td>
                  <td className="px-3 py-3 text-right text-white">{usd(h.marketValue)}</td>
                  <td className={`px-3 py-3 text-right ${h.dayChange === null ? "text-white/40" : tone(h.dayChange)}`}>
                    {h.dayChange === null ? "—" : signedUsd(h.dayChange)}
                  </td>
                  <td className={`px-3 py-3 text-right ${tone(h.unrealized)}`}>
                    {signedUsd(h.unrealized)}
                    <div className="text-[11px] opacity-75">{signedPct(h.unrealizedPct)}</div>
                  </td>
                  <td className="px-6 py-3 text-right text-white/60">{((h.marketValue / total) * 100).toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function StatusPill({ status }: { status: string }) {
  const styles: Record<string, string> = {
    filled: "bg-emerald-400/10 text-emerald-300",
    open: "bg-sky-400/10 text-sky-300",
    cancelled: "bg-white/5 text-white/45",
    rejected: "bg-rose-400/10 text-rose-300",
  };
  return <span className={`rounded-full px-2 py-0.5 text-[11px] capitalize ${styles[status] ?? ""}`}>{status}</span>;
}

type Order = Portfolio["history"][number];

function OpenOrders({ orders }: { orders: Order[] }) {
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <h2 className="border-b border-white/10 px-4 py-3 font-semibold text-white">Open orders</h2>
      <ul className="divide-y divide-white/5">
        {orders.map((o) => (
          <li key={o.id} className="flex items-center justify-between px-6 py-3 text-sm">
            <span className="font-mono">
              <span className={o.side === "buy" ? "text-emerald-300" : "text-rose-300"}>{o.side.toUpperCase()}</span>{" "}
              <span className="text-white/85">
                {o.qty} {o.symbol}
              </span>{" "}
              <span className="text-white/50">limit {o.limitPrice === null ? "" : usd(o.limitPrice)}</span>
            </span>
            <span className="flex items-center gap-3">
              <span className="text-xs text-white/40">{when(o.createdAt)} ET</span>
              <CancelButton orderId={o.id} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function History({ orders }: { orders: Order[] }) {
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <h2 className="border-b border-white/10 px-4 py-3 font-semibold text-white">Order history</h2>
      {orders.length === 0 ? (
        <p className="p-8 text-center text-sm text-white/45">No orders yet.</p>
      ) : (
        <div className="max-h-[480px] overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-background/90 text-left text-[11px] uppercase tracking-wider text-white/40 backdrop-blur">
              <tr>
                <th className="px-6 py-3 font-medium">Time (ET)</th>
                <th className="px-3 py-3 font-medium">Order</th>
                <th className="px-3 py-3 text-right font-medium">Shares</th>
                <th className="px-3 py-3 text-right font-medium">Fill price</th>
                <th className="px-3 py-3 text-right font-medium">Total</th>
                <th className="px-6 py-3 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {orders.map((o) => (
                <tr key={o.id} className="border-t border-white/5">
                  <td className="px-6 py-2.5 text-white/55">{when(o.filledAt ?? o.createdAt)}</td>
                  <td className="px-3 py-2.5">
                    <span className={o.side === "buy" ? "text-emerald-300" : "text-rose-300"}>{o.side.toUpperCase()}</span>{" "}
                    <Link href={`/ticker/${o.symbol}`} className="text-white/85 hover:text-accent">
                      {o.symbol}
                    </Link>{" "}
                    <span className="text-xs text-white/40">{o.type}</span>
                  </td>
                  <td className="px-3 py-2.5 text-right text-white/80">{o.qty.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2.5 text-right text-white/80">{o.fillPrice === null ? "—" : usd(o.fillPrice)}</td>
                  <td className="px-3 py-2.5 text-right text-white">{o.fillPrice === null ? "—" : usd(o.fillPrice * o.qty)}</td>
                  <td className="px-6 py-2.5 text-right">
                    <StatusPill status={o.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
