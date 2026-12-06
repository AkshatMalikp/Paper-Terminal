"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cancelOrderAction, placeOrderAction } from "@/app/actions/trading";
import { usd } from "@/components/market/format";

export interface TicketContext {
  cash: number;
  shares: number;
  avgCost: number;
  openOrders: { id: string; side: "buy" | "sell"; qty: number; limitPrice: number }[];
}

const SLIPPAGE = 0.0005;

export function OrderTicket({
  symbol,
  price,
  marketOpen,
  ctx,
}: {
  symbol: string;
  price: number;
  marketOpen: boolean;
  ctx: TicketContext | null; // null = signed out
}) {
  const router = useRouter();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [type, setType] = useState<"market" | "limit">("market");
  const [qty, setQty] = useState("1");
  const [limit, setLimit] = useState(price.toFixed(2));
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const q = Math.max(0, Math.floor(Number(qty) || 0));
  const unit = type === "limit" ? Number(limit) || 0 : side === "buy" ? price * (1 + SLIPPAGE) : price * (1 - SLIPPAGE);
  const total = q * unit;
  const maxBuy = ctx ? Math.floor(ctx.cash / (type === "limit" ? Number(limit) || price : price * (1 + SLIPPAGE))) : 0;
  const tooMuch = ctx ? (side === "buy" ? total > ctx.cash : q > ctx.shares) : false;

  function submit() {
    setResult(null);
    startTransition(async () => {
      const res = await placeOrderAction({
        symbol,
        side,
        type,
        qty: q,
        limitPrice: type === "limit" ? Number(limit) : undefined,
      });
      setResult(res);
      if (res.ok) router.refresh();
    });
  }

  function cancel(id: string) {
    startTransition(async () => {
      setResult(await cancelOrderAction(id));
      router.refresh();
    });
  }

  const accent = side === "buy" ? "from-emerald-400 to-teal-300" : "from-rose-400 to-pink-300";

  return (
    <aside className="glass flex flex-col gap-3 rounded-2xl p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-white">Trade {symbol}</h2>
        <span
          className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] ${
            marketOpen ? "bg-emerald-400/10 text-emerald-300" : "bg-white/5 text-white/50"
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${marketOpen ? "animate-pulse bg-emerald-400" : "bg-white/40"}`} />
          {marketOpen ? "Market open" : "Market closed"}
        </span>
      </div>

      {/* buy / sell */}
      <div className="glass-input grid grid-cols-2 rounded-xl p-1">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            onClick={() => setSide(s)}
            className={`rounded-lg py-2 text-sm font-semibold capitalize transition ${
              side === s
                ? s === "buy"
                  ? "bg-emerald-400/20 text-emerald-200"
                  : "bg-rose-400/20 text-rose-200"
                : "text-white/45 hover:text-white/75"
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      {/* market / limit */}
      <div className="flex gap-2 text-xs">
        {(["market", "limit"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setType(t)}
            className={`rounded-lg border px-3 py-1.5 capitalize transition ${
              type === t ? "border-white/20 bg-white/10 text-white" : "border-transparent text-white/45 hover:text-white/75"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <label className="block">
        <span className="mb-1.5 flex justify-between text-[11px] uppercase tracking-wider text-white/45">
          Shares
          {ctx && (
            <button
              type="button"
              className="normal-case tracking-normal text-accent hover:underline"
              onClick={() => setQty(String(side === "buy" ? Math.max(maxBuy, 0) : ctx.shares))}
            >
              Max {side === "buy" ? maxBuy.toLocaleString("en-US") : ctx.shares.toLocaleString("en-US")}
            </button>
          )}
        </span>
        <input
          inputMode="numeric"
          value={qty}
          onChange={(e) => setQty(e.target.value.replace(/[^\d]/g, ""))}
          className="glass-input w-full rounded-xl px-4 py-2.5 font-mono text-white"
        />
      </label>

      {type === "limit" && (
        <label className="block">
          <span className="mb-1.5 block text-[11px] uppercase tracking-wider text-white/45">Limit price</span>
          <input
            inputMode="decimal"
            value={limit}
            onChange={(e) => setLimit(e.target.value.replace(/[^\d.]/g, ""))}
            className="glass-input w-full rounded-xl px-4 py-2.5 font-mono text-white"
          />
        </label>
      )}

      <dl className="space-y-1.5 rounded-xl border border-white/8 bg-white/[0.03] p-3 text-sm">
        <div className="flex justify-between">
          <dt className="text-white/45">{type === "market" ? "Est. price" : "Limit"}</dt>
          <dd className="font-mono text-white/85">{usd(unit)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-white/45">Est. {side === "buy" ? "cost" : "proceeds"}</dt>
          <dd className="font-mono text-white">{usd(total)}</dd>
        </div>
        {ctx && (
          <>
            <div className="flex justify-between">
              <dt className="text-white/45">Buying power</dt>
              <dd className="font-mono text-white/70">{usd(ctx.cash)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-white/45">You own</dt>
              <dd className="font-mono text-white/70">
                {ctx.shares.toLocaleString("en-US")} sh{ctx.shares > 0 ? ` @ ${usd(ctx.avgCost)}` : ""}
              </dd>
            </div>
          </>
        )}
      </dl>

      {ctx ? (
        <button
          onClick={submit}
          disabled={pending || q < 1 || tooMuch || (type === "limit" && !(Number(limit) > 0))}
          className={`rounded-xl bg-gradient-to-r ${accent} py-3 text-sm font-semibold text-black shadow-lg transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40`}
        >
          {pending
            ? "Placing order…"
            : tooMuch
              ? side === "buy"
                ? "Not enough cash"
                : "Not enough shares"
              : `${side === "buy" ? "Buy" : "Sell"} ${q || ""} ${symbol}`}
        </button>
      ) : (
        <Link
          href={`/sign-in?next=/ticker/${symbol}`}
          className="rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 py-3 text-center text-sm font-semibold text-black hover:brightness-110"
        >
          Sign in to trade
        </Link>
      )}

      {result && (
        <p
          role="status"
          className={`rounded-xl border px-3 py-2 text-sm ${
            result.ok ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-100" : "border-rose-400/30 bg-rose-500/10 text-rose-100"
          }`}
        >
          {result.message}
          {result.ok && (
            <>
              {" "}
              <Link href="/portfolio" className="underline">
                View portfolio
              </Link>
            </>
          )}
        </p>
      )}

      {ctx && ctx.openOrders.length > 0 && (
        <div>
          <div className="mb-1.5 text-[11px] uppercase tracking-wider text-white/45">Open orders</div>
          <ul className="space-y-1.5">
            {ctx.openOrders.map((o) => (
              <li key={o.id} className="flex items-center justify-between rounded-lg bg-white/[0.04] px-3 py-2 text-xs">
                <span className={o.side === "buy" ? "text-emerald-300" : "text-rose-300"}>
                  {o.side.toUpperCase()} {o.qty} @ {usd(o.limitPrice)}
                </span>
                <button onClick={() => cancel(o.id)} disabled={pending} className="text-white/50 hover:text-white">
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-white/35">
        Paper trading with simulated cash. Market orders fill right away at the last trade price plus {SLIPPAGE * 1e4} bps
        {marketOpen ? "" : ", even while the market is closed"}. Limit orders wait until the price reaches your limit.
      </p>
    </aside>
  );
}
