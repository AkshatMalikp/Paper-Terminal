import Link from "next/link";
import { Suspense } from "react";
import { UserMenu } from "@/components/auth/user-menu";
import { PriceChart } from "@/components/price-chart";
import { sampleBars } from "@/lib/sample-bars";
import { getPaperAccount, requireSession } from "@/lib/session";

const panels = ["Watchlist", "Order entry", "Positions", "Journal"];
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export default function Home() {
  return (
    <main className="relative flex h-screen flex-col gap-3 p-3 font-mono text-sm text-white/85">
      <div className="aurora" aria-hidden />
      <Suspense fallback={<DashboardSkeleton />}>
        <Dashboard />
      </Suspense>
    </main>
  );
}

/** Validates the session server-side before rendering anything account-specific. */
async function Dashboard() {
  const { user } = await requireSession();
  const account = await getPaperAccount(user.id);

  return (
    <>
      <header className="glass flex items-center gap-4 rounded-2xl px-4 py-2">
        <Link href="/" className="font-bold tracking-[0.2em] text-accent">PAPER TERMINAL</Link>
        <input
          className="glass-input flex-1 rounded-xl px-3 py-1.5 placeholder:text-white/30"
          placeholder="Command bar: type a ticker, e.g. AAPL <GO>"
        />
        <div className="text-right leading-tight">
          <div className="text-[10px] uppercase tracking-wider text-white/40">Cash</div>
          <div className="text-white/90">{account ? usd.format(Number(account.cashBalance)) : "—"}</div>
        </div>
        <UserMenu name={user.name} email={user.email} />
      </header>
      <div className="grid flex-1 grid-cols-[1fr_320px] gap-3 overflow-hidden">
        <section className="glass flex flex-col overflow-hidden rounded-2xl">
          <div className="border-b border-white/10 px-4 py-2 text-white/45">DEMO · 1D · sample data</div>
          <div className="flex-1">
            <PriceChart bars={sampleBars()} />
          </div>
        </section>
        <aside className="grid grid-rows-4 gap-3">
          {panels.map((p) => (
            <div key={p} className="glass rounded-2xl p-4">
              <div className="mb-2 text-xs uppercase tracking-wider text-white/45">{p}</div>
              <div className="text-white/25">coming soon</div>
            </div>
          ))}
        </aside>
      </div>
    </>
  );
}

function DashboardSkeleton() {
  return (
    <>
      <div className="glass h-12 animate-pulse rounded-2xl" />
      <div className="grid flex-1 grid-cols-[1fr_320px] gap-3">
        <div className="glass animate-pulse rounded-2xl" />
        <div className="glass animate-pulse rounded-2xl" />
      </div>
    </>
  );
}
