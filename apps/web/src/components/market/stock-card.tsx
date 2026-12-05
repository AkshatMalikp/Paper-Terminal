import Link from "next/link";
import type { TickerSummary } from "@/lib/market";
import { compact, signedPct, usd } from "./format";
import { Sparkline } from "./sparkline";

export function StockCard({ t, rank }: { t: TickerSummary; rank: number }) {
  const up = t.change >= 0;
  return (
    <Link
      href={`/ticker/${t.symbol}`}
      className="glass group relative flex flex-col overflow-hidden rounded-2xl p-4 transition duration-200 hover:-translate-y-0.5 hover:border-white/25"
    >
      {/* soft glow in the card's direction colour */}
      <div
        className={`pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full blur-2xl transition-opacity group-hover:opacity-100 ${
          up ? "bg-emerald-400/15" : "bg-rose-400/15"
        } opacity-60`}
      />
      <div className="flex items-start justify-between">
        <div>
          <div className="font-mono text-lg font-semibold text-white">{t.symbol}</div>
          <div className="max-w-[9rem] truncate text-xs text-white/45">{t.name ?? "US equity"}</div>
        </div>
        <span className="font-mono text-[10px] text-white/30">#{rank}</span>
      </div>
      <div className="my-3">
        <Sparkline values={t.spark ?? []} up={up} id={t.symbol} />
      </div>
      <div className="mt-auto flex items-end justify-between">
        <div className="font-mono text-base text-white/90">{usd(t.price)}</div>
        <span
          className={`rounded-full px-2 py-0.5 font-mono text-xs ${
            up ? "bg-emerald-400/15 text-emerald-300" : "bg-rose-400/15 text-rose-300"
          }`}
        >
          {up ? "▲" : "▼"} {signedPct(t.changePct)}
        </span>
      </div>
      <div className="mt-1 text-[11px] text-white/35">Vol {compact(t.volume)}</div>
    </Link>
  );
}
