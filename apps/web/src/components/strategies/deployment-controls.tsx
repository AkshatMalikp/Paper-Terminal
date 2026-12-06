"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { runNowAction, stopStrategyAction } from "@/app/actions/strategies";

export function DeploymentControls({ deploymentId, runLabel = "Rebalance now" }: { deploymentId: string; runLabel?: string }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<{ ok: boolean; message: string }>) =>
    start(async () => {
      setMsg(null);
      const res = await fn();
      setMsg(res);
      setConfirmStop(false);
      router.refresh();
    });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {msg && <span className={`text-xs ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.message}</span>}
      <button
        disabled={pending}
        onClick={() => run(() => runNowAction(deploymentId))}
        className="glass-input rounded-xl px-3 py-1.5 text-xs font-medium text-white/80 hover:text-white disabled:opacity-50"
      >
        {pending ? "Working…" : runLabel}
      </button>
      {!confirmStop ? (
        <button disabled={pending} onClick={() => setConfirmStop(true)} className="rounded-xl border border-rose-400/30 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/10">
          Stop
        </button>
      ) : (
        <span className="flex items-center gap-1.5 text-xs">
          <button disabled={pending} onClick={() => run(() => stopStrategyAction(deploymentId, true))} className="rounded-xl bg-rose-500/80 px-3 py-1.5 font-semibold text-white">
            Stop &amp; close positions
          </button>
          <button disabled={pending} onClick={() => run(() => stopStrategyAction(deploymentId, false))} className="glass-input rounded-xl px-3 py-1.5 text-white/80">
            Stop, keep positions
          </button>
          <button onClick={() => setConfirmStop(false)} className="px-1 text-white/40 hover:text-white/70">
            Cancel
          </button>
        </span>
      )}
    </div>
  );
}

/**
 * Strategy 27 refreshes its orders every 5 minutes while the page is open: reloading the server
 * component runs whatever is due (nothing runs in the background).
 */
export function IntradayRefresher({ everyMs = 5 * 60 * 1000 + 5_000 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, everyMs);
    return () => clearInterval(t);
  }, [router, everyMs]);
  return null;
}
