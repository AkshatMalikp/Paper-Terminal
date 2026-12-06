"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cancelFuturesOrderAction, placeFuturesOrderAction } from "@/app/actions/futures";
import { usd } from "@/components/market/format";
import type { FuturesContract } from "@/lib/futures/contracts";

export interface FuturesTicketContext {
  available: number;
  netLiq: number;
  position: { qty: number; avgPrice: number; openPnl: number } | null;
  openOrders: { id: string; side: "buy" | "sell"; qty: number; limitPrice: number }[];
}

const fmt = (c: FuturesContract, v: number) =>
  v.toLocaleString("en-US", { minimumFractionDigits: c.decimals, maximumFractionDigits: c.decimals });

export function FuturesTicket({ c, price, ctx }: { c: FuturesContract; price: number; ctx: FuturesTicketContext | null }) {
  const router = useRouter();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [type, setType] = useState<"market" | "limit">("market");
  const [qty, setQty] = useState("1");
  const [limit, setLimit] = useState(fmt(c, price).replace(/,/g, ""));
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const q = Math.max(0, Math.floor(Number(qty) || 0));
  const P = ctx?.position?.qty ?? 0;
  const delta = side === "buy" ? q : -q;
  const exposureAdded = Math.max(0, Math.abs(P + delta) - Math.abs(P));
  const marginNeeded = exposureAdded * c.initialMargin;
  const ref = type === "limit" ? Number(limit) || price : price;
  const notional = q * ref * c.multiplier;
  const leverage = q && c.initialMargin ? notional / (q * c.initialMargin) : 0;
  const tooMuch = ctx ? marginNeeded > ctx.available + 1e-6 : false;
  const maxContracts = ctx ? Math.max(0, Math.floor(ctx.available / c.initialMargin)) : 0;

  function send(input: { side: "buy" | "sell"; type: "market" | "limit"; qty: number; limitPrice?: number }) {
    setResult(null);
    startTransition(async () => {
      const res = await placeFuturesOrderAction({ symbol: c.symbol, ...input });
      setResult(res);
      if (res.ok) router.refresh();
    });
  }

  const long = side === "buy";

  return (
    <aside className="glass flex flex-col gap-3 rounded-2xl p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-white">Trade {c.symbol}</h2>
        <span className="rounded-full bg-white/5 px-2.5 py-1 text-[11px] text-white/50">{usd(c.initialMargin)} / contract</span>
      </div>

      <div className="glass-input grid grid-cols-2 rounded-xl p-1 text-sm">
        <button
          onClick={() => setSide("buy")}
          className={`rounded-lg py-2 font-medium transition ${long ? "bg-emerald-400/20 text-emerald-300" : "text-white/50 hover:text-white"}`}
        >
          Buy · Long
        </button>
        <button
          onClick={() => setSide("sell")}
          className={`rounded-lg py-2 font-medium transition ${!long ? "bg-rose-400/20 text-rose-300" : "text-white/50 hover:text-white"}`}
        >
          Sell · Short
        </button>
      </div>

      <div className="flex gap-1 text-xs">
        {(["market", "limit"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setType(t)}
            className={`rounded-lg px-3 py-1.5 capitalize ${type === t ? "bg-white/10 text-white" : "text-white/45 hover:text-white"}`}
          >
            {t}
          </button>
        ))}
      </div>

      <label className="block">
        <span className="text-[11px] uppercase tracking-wider text-white/45">Contracts</span>
        <div className="glass-input mt-1 flex items-center rounded-xl">
          <button onClick={() => setQty(String(Math.max(1, q - 1)))} className="px-3 py-2 text-white/60 hover:text-white" aria-label="Fewer">
            −
          </button>
          <input
            value={qty}
            onChange={(e) => setQty(e.target.value.replace(/[^0-9]/g, ""))}
            inputMode="numeric"
            className="w-full bg-transparent py-2 text-center font-mono text-white outline-none"
          />
          <button onClick={() => setQty(String(q + 1))} className="px-3 py-2 text-white/60 hover:text-white" aria-label="More">
            +
          </button>
        </div>
      </label>

      {type === "limit" && (
        <label className="block">
          <span className="text-[11px] uppercase tracking-wider text-white/45">Limit price</span>
          <input
            value={limit}
            onChange={(e) => setLimit(e.target.value.replace(/[^0-9.]/g, ""))}
            inputMode="decimal"
            className="glass-input mt-1 w-full rounded-xl px-3 py-2 font-mono text-white outline-none"
          />
          <span className="mt-1 block text-[11px] text-white/35">Rounded to the {c.tick} tick</span>
        </label>
      )}

      <dl className="space-y-1.5 rounded-xl bg-white/[0.03] p-3 text-xs">
        <Row k="Notional value" v={usd(notional)} />
        <Row k="Margin required" v={exposureAdded ? usd(marginNeeded) : "None (reduces position)"} warn={tooMuch} />
        <Row k="Leverage" v={leverage ? `${leverage.toFixed(1)}×` : "–"} />
        <Row k="1 tick move" v={`${usd(c.tick * c.multiplier * q)}`} />
        <Row k="Fees" v={usd(c.fee * q)} />
        {ctx && <Row k="Available margin" v={usd(ctx.available)} />}
      </dl>

      {ctx ? (
        <>
          <button
            disabled={pending || q < 1 || tooMuch}
            onClick={() => send({ side, type, qty: q, limitPrice: type === "limit" ? Number(limit) : undefined })}
            className={`rounded-xl py-2.5 text-sm font-semibold text-black transition disabled:cursor-not-allowed disabled:opacity-40 ${
              long ? "bg-emerald-400 hover:bg-emerald-300" : "bg-rose-400 hover:bg-rose-300"
            }`}
          >
            {pending ? "Sending…" : `${long ? "Buy" : "Sell"} ${q || ""} ${c.symbol} ${type === "limit" ? "limit" : "at market"}`}
          </button>
          {tooMuch && <p className="text-xs text-rose-300">Not enough margin. You can open up to {maxContracts} more.</p>}
        </>
      ) : (
        <Link
          href={`/sign-in?next=/futures/${c.symbol}`}
          className="rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 py-2.5 text-center text-sm font-semibold text-black"
        >
          Sign in to trade
        </Link>
      )}

      {result && <p className={`text-xs ${result.ok ? "text-emerald-300" : "text-rose-300"}`}>{result.message}</p>}

      {ctx?.position && (
        <div className="rounded-xl border border-white/10 p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-white/50">Position</span>
            <span className={`font-mono font-semibold ${ctx.position.qty > 0 ? "text-emerald-300" : "text-rose-300"}`}>
              {ctx.position.qty > 0 ? "LONG" : "SHORT"} {Math.abs(ctx.position.qty)}
            </span>
          </div>
          <div className="mt-1 flex justify-between text-white/50">
            <span>Avg {fmt(c, ctx.position.avgPrice)}</span>
            <span className={`font-mono ${ctx.position.openPnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
              {ctx.position.openPnl >= 0 ? "+" : "−"}
              {usd(Math.abs(ctx.position.openPnl))}
            </span>
          </div>
          <button
            disabled={pending}
            onClick={() => send({ side: ctx.position!.qty > 0 ? "sell" : "buy", type: "market", qty: Math.abs(ctx.position!.qty) })}
            className="mt-2 w-full rounded-lg bg-white/[0.06] py-1.5 text-white/80 hover:bg-white/10"
          >
            Flatten at market
          </button>
        </div>
      )}

      {ctx && ctx.openOrders.length > 0 && (
        <div className="space-y-1.5 text-xs">
          <div className="text-[11px] uppercase tracking-wider text-white/45">Working orders</div>
          {ctx.openOrders.map((o) => (
            <div key={o.id} className="flex items-center justify-between rounded-lg bg-white/[0.04] px-3 py-1.5">
              <span className={o.side === "buy" ? "text-emerald-300" : "text-rose-300"}>
                {o.side === "buy" ? "Buy" : "Sell"} {o.qty} @ {fmt(c, o.limitPrice)}
              </span>
              <button
                onClick={() =>
                  startTransition(async () => {
                    setResult(await cancelFuturesOrderAction(o.id));
                    router.refresh();
                  })
                }
                className="text-white/45 hover:text-white"
              >
                Cancel
              </button>
            </div>
          ))}
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-white/35">
        Paper futures. Prices are delayed, margins are approximate, and P&amp;L is settled into cash daily. If equity falls below
        maintenance margin, positions are closed automatically.
      </p>
    </aside>
  );
}

function Row({ k, v, warn }: { k: string; v: string; warn?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-white/45">{k}</dt>
      <dd className={`font-mono ${warn ? "text-rose-300" : "text-white/85"}`}>{v}</dd>
    </div>
  );
}
