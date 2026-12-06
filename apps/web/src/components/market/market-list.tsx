import Link from "next/link";
import { changeColor, signedPct, usd } from "./format";
import { Sparkline } from "./sparkline";
import type { TickerSummary } from "@/lib/market";

/** Compact watchlist-style panel of the most active names. */
export function MarketList({ items, active, title = "Most active" }: { items: TickerSummary[]; active?: string; title?: string }) {
  return (
    <section className="glass overflow-hidden rounded-2xl">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-[0.18em] text-white/60">{title}</h2>
        <span className="text-[10px] text-white/30">{items.length}</span>
      </div>
      <ul className="max-h-[calc(100vh-9rem)] divide-y divide-white/[0.05] overflow-y-auto">
        {items.map((t) => (
          <li key={t.symbol}>
            <Link
              href={`/ticker/${t.symbol}`}
              className={`grid grid-cols-[1fr_auto] items-center gap-x-3 px-4 py-2 transition ${
                active === t.symbol ? "bg-amber-400/10" : "hover:bg-white/[0.04]"
              }`}
            >
              <div className="min-w-0">
                <div className={`font-mono text-sm font-semibold ${active === t.symbol ? "text-accent" : "text-white"}`}>{t.symbol}</div>
                <div className="truncate text-[11px] text-white/40">{t.name ?? ""}</div>
              </div>
              <div className="text-right">
                <div className="font-mono text-sm text-white/90">{usd(t.price)}</div>
                <div className={`font-mono text-[11px] ${changeColor(t.change)}`}>{signedPct(t.changePct)}</div>
              </div>
              {t.spark && t.spark.length > 1 && (
                <div className="col-span-2 mt-1 opacity-70">
                  <Sparkline values={t.spark} up={t.change >= 0} id={`ml-${t.symbol}`} className="h-5" />
                </div>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
