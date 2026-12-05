import { PriceChart } from "@/components/price-chart";
import { sampleBars } from "@/lib/sample-bars";

const panels = ["Watchlist", "Order entry", "Positions", "Journal"];

export default function Home() {
  return (
    <main className="flex h-screen flex-col bg-[#0b0e11] font-mono text-sm text-[#d1d4dc]">
      <header className="flex items-center gap-4 border-b border-[#1a1f24] px-4 py-2">
        <span className="font-bold text-[#f0b90b]">PAPER TERMINAL</span>
        <input
          className="flex-1 rounded bg-[#161a1e] px-3 py-1 outline-none placeholder:text-[#5d6670]"
          placeholder="Command bar: type a ticker, e.g. AAPL <GO>"
        />
        <span className="text-[#5d6670]">paper account · $100,000.00</span>
      </header>
      <div className="grid flex-1 grid-cols-[1fr_320px] gap-px bg-[#1a1f24]">
        <section className="flex flex-col bg-[#0b0e11]">
          <div className="border-b border-[#1a1f24] px-3 py-1 text-[#5d6670]">DEMO · 1D · sample data</div>
          <div className="flex-1">
            <PriceChart bars={sampleBars()} />
          </div>
        </section>
        <aside className="grid grid-rows-4 gap-px bg-[#1a1f24]">
          {panels.map((p) => (
            <div key={p} className="bg-[#0b0e11] p-3">
              <div className="mb-2 text-xs uppercase tracking-wider text-[#5d6670]">{p}</div>
              <div className="text-[#3d454d]">coming soon</div>
            </div>
          ))}
        </aside>
      </div>
    </main>
  );
}
