import Link from "next/link";
import { usd } from "@/components/market/format";
import { formatPrice, getContract } from "@/lib/futures/contracts";
import type { FuturesAccount } from "@/lib/futures/engine";
import { CancelFuturesButton } from "./cancel-futures-button";

const signed = (v: number) => `${v >= 0 ? "+" : "−"}${usd(Math.abs(v))}`;
const tone = (v: number) => (v > 0 ? "text-emerald-300" : v < 0 ? "text-rose-300" : "text-white/70");

export function MarginCallBanner({ alert }: { alert: string | null }) {
  if (!alert) return null;
  return <div className="rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{alert}</div>;
}

/** Net liquidation value, margin in use and the cushion above maintenance. */
export function FuturesAccountStrip({ f }: { f: FuturesAccount }) {
  const usedPct = f.netLiq > 0 ? Math.min(100, (f.marginUsed / f.netLiq) * 100) : 0;
  const maintPct = f.netLiq > 0 ? Math.min(100, (f.maintenance / f.netLiq) * 100) : 0;
  const cushion = f.netLiq - f.maintenance;
  const danger = f.maintenance > 0 && cushion < f.maintenance * 0.25;
  return (
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1.3fr_1fr_1fr_1fr_1fr]">
      <div className="glass rounded-2xl p-4 sm:col-span-2 xl:col-span-1">
        <div className="text-[11px] uppercase tracking-wider text-white/45">Net liquidation</div>
        <div className="mt-1 font-mono text-2xl text-white">{usd(f.netLiq)}</div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10" title="Initial margin in use (bar) and maintenance level (line)">
          <div className="relative h-full">
            <div className={`h-full rounded-full ${danger ? "bg-rose-400" : "bg-amber-400"}`} style={{ width: `${usedPct}%` }} />
            <div className="absolute inset-y-0 w-0.5 bg-white/80" style={{ left: `${maintPct}%` }} />
          </div>
        </div>
        <div className="mt-1 text-[11px] text-white/40">{usedPct.toFixed(0)}% of equity used as margin</div>
      </div>
      <Tile label="Available margin" value={usd(f.available)} sub="To open new contracts" valueClass={f.available < 0 ? "text-rose-300" : "text-white"} />
      <Tile label="Margin in use" value={usd(f.marginUsed)} sub={`Maintenance ${usd(f.maintenance)}`} />
      <Tile label="Open P&L" value={signed(f.openPnl)} valueClass={tone(f.openPnl)} sub={`${signed(f.unsettledPnl)} since last settlement`} />
      <Tile label="Realized P&L" value={signed(f.realized)} valueClass={tone(f.realized)} sub="Closed trades, after fees" />
    </section>
  );
}

function Tile({ label, value, sub, valueClass = "text-white" }: { label: string; value: string; sub: string; valueClass?: string }) {
  return (
    <div className="glass rounded-2xl p-4">
      <div className="text-[11px] uppercase tracking-wider text-white/45">{label}</div>
      <div className={`mt-1 font-mono text-xl ${valueClass}`}>{value}</div>
      <div className="mt-1 text-[11px] text-white/40">{sub}</div>
    </div>
  );
}

export function FuturesPositionsTable({ f, title = "Futures positions" }: { f: FuturesAccount; title?: string }) {
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <h2 className="font-semibold text-white">{title}</h2>
        <span className="text-xs text-white/40">Notional {usd(f.notional)}</span>
      </div>
      {f.holdings.length === 0 ? (
        <div className="p-8 text-center text-sm text-white/50">
          No open futures. Try a micro contract like{" "}
          <Link href="/futures/MES" className="font-mono text-accent hover:underline">
            MES
          </Link>{" "}
          or{" "}
          <Link href="/futures/MGC" className="font-mono text-accent hover:underline">
            MGC
          </Link>
          .
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-white/40">
              <tr>
                <th className="px-4 py-2 font-medium">Contract</th>
                <th className="px-4 py-2 text-right font-medium">Position</th>
                <th className="px-4 py-2 text-right font-medium">Avg price</th>
                <th className="px-4 py-2 text-right font-medium">Last</th>
                <th className="px-4 py-2 text-right font-medium">Open P&amp;L</th>
                <th className="px-4 py-2 text-right font-medium">Today</th>
                <th className="px-4 py-2 text-right font-medium">Notional</th>
                <th className="px-4 py-2 text-right font-medium">Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {f.holdings.map((h) => {
                const c = getContract(h.symbol)!;
                return (
                  <tr key={h.symbol} className="hover:bg-white/[0.03]">
                    <td className="px-4 py-2.5">
                      <Link href={`/futures/${h.symbol}`} className="font-mono font-semibold text-accent hover:underline">
                        {h.symbol}
                      </Link>
                      <div className="text-[11px] text-white/40">{h.name}</div>
                    </td>
                    <td className={`px-4 py-2.5 text-right font-mono ${h.qty > 0 ? "text-emerald-300" : "text-rose-300"}`}>
                      {h.qty > 0 ? "Long" : "Short"} {Math.abs(h.qty)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-white/80">{formatPrice(c, h.avgPrice)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-white/80">
                      {h.last === null ? "–" : formatPrice(c, h.last)}
                      {h.source === "proxy" && <span className="ml-1 text-[10px] text-amber-300">sim</span>}
                    </td>
                    <td className={`px-4 py-2.5 text-right font-mono ${tone(h.openPnl)}`}>{signed(h.openPnl)}</td>
                    <td className={`px-4 py-2.5 text-right font-mono ${tone(h.dayPnl ?? 0)}`}>{h.dayPnl === null ? "–" : signed(h.dayPnl)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-white/70">{usd(h.notional)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-white/70">{usd(h.initialMargin)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function FuturesOrdersTable({ f, symbol }: { f: FuturesAccount; symbol?: string }) {
  const rows = symbol ? f.orders.filter((o) => o.symbol === symbol) : f.orders;
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <div className="border-b border-white/10 px-4 py-3">
        <h2 className="font-semibold text-white">{symbol ? `${symbol} orders` : "Futures orders"}</h2>
      </div>
      {rows.length === 0 ? (
        <div className="p-6 text-center text-sm text-white/45">No futures orders yet.</div>
      ) : (
        <div className="max-h-96 overflow-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead className="sticky top-0 bg-background/90 text-left text-[11px] uppercase tracking-wider text-white/40 backdrop-blur">
              <tr>
                <th className="px-4 py-2 font-medium">Time</th>
                <th className="px-4 py-2 font-medium">Order</th>
                <th className="px-4 py-2 text-right font-medium">Fill</th>
                <th className="px-4 py-2 text-right font-medium">Realized</th>
                <th className="px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {rows.map((o) => {
                const c = getContract(o.symbol);
                const px = (v: number) => (c ? formatPrice(c, v) : v.toString());
                return (
                  <tr key={o.id}>
                    <td className="whitespace-nowrap px-4 py-2 text-xs text-white/45">
                      {new Date(o.createdAt).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                    </td>
                    <td className="px-4 py-2">
                      <span className={o.side === "buy" ? "text-emerald-300" : "text-rose-300"}>{o.side === "buy" ? "Buy" : "Sell"}</span>{" "}
                      <span className="text-white/80">
                        {o.qty} <span className="font-mono">{o.symbol}</span> {o.type === "limit" && o.limitPrice !== null ? `limit ${px(o.limitPrice)}` : "market"}
                      </span>
                      {o.note && <div className={`text-[11px] ${o.note.startsWith("Margin call") ? "text-rose-300" : "text-white/40"}`}>{o.note}</div>}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-white/80">{o.fillPrice === null ? "–" : px(o.fillPrice)}</td>
                    <td className={`px-4 py-2 text-right font-mono ${tone(o.realizedPnl ?? 0)}`}>
                      {o.realizedPnl ? signed(o.realizedPnl) : "–"}
                    </td>
                    <td className="px-4 py-2">
                      {o.status === "open" ? (
                        <span className="flex items-center gap-2">
                          <span className="text-amber-300">Working</span>
                          <CancelFuturesButton id={o.id} />
                        </span>
                      ) : (
                        <span className={o.status === "filled" ? "text-white/60" : "text-white/35"}>{o.status}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function SettlementsTable({ f }: { f: FuturesAccount }) {
  if (!f.settlements.length) return null;
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <div className="border-b border-white/10 px-4 py-3">
        <h2 className="font-semibold text-white">Daily settlements</h2>
        <p className="text-xs text-white/40">Mark-to-market cash moved into or out of your account each trading day.</p>
      </div>
      <ul className="max-h-72 divide-y divide-white/[0.05] overflow-auto text-sm">
        {f.settlements.map((s) => {
          const c = getContract(s.symbol);
          const px = (v: number) => (c ? formatPrice(c, v) : String(v));
          return (
            <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-2">
              <span className="text-white/70">
                <span className="font-mono">{s.symbol}</span> {s.qty > 0 ? "long" : "short"} {Math.abs(s.qty)} · {px(s.fromPrice)} → {px(s.toPrice)}
              </span>
              <span className={`font-mono ${tone(s.amount)}`}>{signed(s.amount)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
