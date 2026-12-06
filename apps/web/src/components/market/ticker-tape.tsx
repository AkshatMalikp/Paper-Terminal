import type { TickerSummary } from "@/lib/market";
import { signedPct, usd } from "./format";

/** Scrolling strip of prices. The list is rendered twice so the loop is seamless. */
export function TickerTape({ items }: { items: TickerSummary[] }) {
  const row = (hidden: boolean) => (
    <div className="flex shrink-0 items-center gap-8 pr-8" aria-hidden={hidden}>
      {items.map((t) => (
        <span key={t.symbol} className="flex items-center gap-2 font-mono text-xs">
          <span className="text-white/80">{t.symbol}</span>
          <span className="text-white/50">{usd(t.price)}</span>
          <span className={t.change >= 0 ? "text-emerald-400" : "text-rose-400"}>{signedPct(t.changePct)}</span>
        </span>
      ))}
    </div>
  );
  return (
    <div className="group overflow-hidden rounded-xl bg-white/[0.03] py-2 [mask-image:linear-gradient(90deg,transparent,black_8%,black_92%,transparent)]">
      <div className="flex w-max animate-[tape_40s_linear_infinite] group-hover:[animation-play-state:paused]">
        {row(false)}
        {row(true)}
      </div>
    </div>
  );
}
