import { connection } from "next/server";
import { Suspense } from "react";
import { TickerSearch } from "@/components/market/ticker-search";
import { TickerTape } from "@/components/market/ticker-tape";
import { getTopTickers } from "@/lib/market";
import { isMarketOpen } from "@/lib/prices";
import { Sidebar } from "./sidebar";

async function MarketStatus() {
  await connection();
  const open = await isMarketOpen();
  return (
    <span className="flex items-center gap-2 text-white/60">
      <span className={`h-1.5 w-1.5 rounded-full ${open ? "animate-pulse bg-emerald-400" : "bg-white/40"}`} />
      US market {open ? "open" : "closed"}
    </span>
  );
}

async function Tape() {
  await connection();
  const { items } = await getTopTickers();
  return <TickerTape items={items} />;
}

/** Full-width terminal layout: left rail, sticky search + tape, then the page. */
export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen lg:pl-[220px]">
      <div className="aurora" aria-hidden />
      {/* usePathname on dynamic routes needs a Suspense boundary under cacheComponents */}
      <Suspense
        fallback={
          <>
            <div className="glass fixed inset-y-0 left-0 z-30 hidden w-[220px] rounded-none border-y-0 border-l-0 lg:block" />
            <div className="glass sticky top-0 z-30 h-[49px] rounded-none border-x-0 border-t-0 lg:hidden" />
          </>
        }
      >
        <Sidebar
          status={
            <Suspense fallback={<span className="text-white/40">Checking market…</span>}>
              <MarketStatus />
            </Suspense>
          }
        />
      </Suspense>
      <div className="sticky top-[49px] z-20 flex items-center gap-3 border-b border-white/[0.06] bg-[#05070d]/60 px-3 py-2 backdrop-blur-xl lg:top-0 lg:px-4">
        <div className="w-full shrink-0 sm:w-80">
          <TickerSearch size="sm" />
        </div>
        <div className="hidden min-w-0 flex-1 sm:block">
          <Suspense fallback={<div className="h-9 animate-pulse rounded-xl bg-white/5" />}>
            <Tape />
          </Suspense>
        </div>
      </div>
      <main className="p-3 lg:p-4">{children}</main>
    </div>
  );
}
