import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { type ReactNode, Suspense } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { LearnChart } from "@/components/strategies/learn-chart";
import { getLearn8, getLearn27, getLearn30 } from "@/lib/strategies/learn";
import { STRATEGIES, type StrategyDef } from "@/lib/strategies/universe";

const byNumber = (id: string) => STRATEGIES.find((s) => String(s.number) === id) ?? null;

export function generateStaticParams() {
  return STRATEGIES.map((s) => ({ id: String(s.number) }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const def = byNumber((await params).id);
  return { title: def ? `Learn: ${def.name} · Paper Terminal` : "Learn · Paper Terminal" };
}

export default function LearnPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <AppShell>
      <Suspense fallback={<div className="glass mx-auto h-[600px] max-w-5xl animate-pulse rounded-2xl" />}>
        <LearnContent params={params} />
      </Suspense>
    </AppShell>
  );
}

async function LearnContent({ params }: { params: Promise<{ id: string }> }) {
  const def = byNumber((await params).id);
  if (!def) notFound();
  return (
    <div className="mx-auto max-w-5xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <Link href="/strategies" className="text-white/50 hover:text-white">
          ← Back to Strategies
        </Link>
        <div className="glass-input flex rounded-lg p-0.5">
          {STRATEGIES.map((s) => (
            <Link
              key={s.id}
              href={`/strategies/learn/${s.number}`}
              className={`rounded-md px-2.5 py-1 ${s.id === def.id ? "bg-amber-400 text-black" : "text-white/60 hover:text-white"}`}
            >
              S{s.number} · {s.name}
            </Link>
          ))}
        </div>
      </div>
      <Hero def={def} />
      {def.number === 8 && <Learn8Body />}
      {def.number === 30 && <Learn30Body />}
      {def.number === 27 && <Learn27Body />}
      <p className="px-1 pb-4 text-[11px] text-white/35">
        Based on Robert Carver, <em>Advanced Futures Trading Strategies</em> (Harriman House, 2023), {def.short}. The explanations here are our own summary;
        read the book for the full rules and Carver&apos;s reasoning. Charts use Yahoo&apos;s free delayed prices and simplified inputs, so they show how the
        rule behaves rather than the exact numbers the live strategy uses. Nothing here is investment advice.
      </p>
    </div>
  );
}

// ---------- building blocks ----------

function Hero({ def }: { def: StrategyDef }) {
  return (
    <section className="glass rounded-2xl p-5">
      <div className="text-[11px] uppercase tracking-[0.2em] text-accent">Learn · {def.source}</div>
      <h1 className="mt-1 text-2xl font-semibold text-white">{def.name}</h1>
      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-white/65">{def.summary}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {def.tags.map((t) => (
          <span key={t} className="rounded-full bg-white/5 px-2.5 py-1 text-[11px] text-white/55">
            {t}
          </span>
        ))}
      </div>
      <Link href="/strategies" className="mt-4 inline-block rounded-xl bg-amber-400 px-4 py-1.5 text-sm font-semibold text-black hover:bg-amber-300">
        Backtest it →
      </Link>
    </section>
  );
}

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="glass rounded-2xl p-5">
      <h2 className="flex items-baseline gap-2 text-lg font-semibold text-white">
        <span className="font-mono text-sm text-accent">{String(n).padStart(2, "0")}</span>
        {title}
      </h2>
      <div className="mt-2 space-y-3 text-sm leading-relaxed text-white/70">{children}</div>
    </section>
  );
}

function Formula({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-white/10 bg-black/30 px-4 py-3 font-mono text-[13px] text-amber-100/90">{children}</div>;
}

function Note({ tone = "info", children }: { tone?: "info" | "warn"; children: ReactNode }) {
  const cls = tone === "warn" ? "border-amber-400/25 bg-amber-400/[0.06] text-amber-100/85" : "border-sky-400/20 bg-sky-400/[0.05] text-sky-100/80";
  return <div className={`rounded-xl border px-4 py-3 text-xs leading-relaxed ${cls}`}>{children}</div>;
}

function TwoCol({ good, bad }: { good: string[]; bad: string[] }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="rounded-xl border border-emerald-400/20 bg-emerald-400/[0.04] p-3">
        <div className="mb-1 text-[11px] uppercase tracking-wider text-emerald-300">Makes money when</div>
        <ul className="space-y-1 text-xs text-white/70">
          {good.map((g) => (
            <li key={g}>+ {g}</li>
          ))}
        </ul>
      </div>
      <div className="rounded-xl border border-rose-400/20 bg-rose-400/[0.04] p-3">
        <div className="mb-1 text-[11px] uppercase tracking-wider text-rose-300">Loses money when</div>
        <ul className="space-y-1 text-xs text-white/70">
          {bad.map((b) => (
            <li key={b}>− {b}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Stats({ rows, caption }: { rows: [string, string][]; caption: string }) {
  return (
    <div>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-white/5 sm:grid-cols-3 lg:grid-cols-6">
        {rows.map(([k, v]) => (
          <div key={k} className="bg-background/60 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-white/40">{k}</div>
            <div className="font-mono text-base text-white">{v}</div>
          </div>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-white/40">{caption}</p>
    </div>
  );
}

function ChartBox({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-white/10 bg-black/20 p-3">
      <div className="text-xs font-medium text-white/80">{title}</div>
      {sub && <div className="mb-1 text-[11px] text-white/40">{sub}</div>}
      {children}
    </div>
  );
}

function ChartFallback() {
  return <div className="h-[260px] animate-pulse rounded-xl bg-white/[0.03]" />;
}

const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

// ---------- Strategy 8 ----------

function Learn8Body() {
  return (
    <>
      <Section n={1} title="The idea in one minute">
        <p>
          Prices of futures tend to keep going in the same direction for a while: oil that has been rising for a month is a little more likely to keep
          rising than to fall. Trend following bets on that. When a market has been going up, hold it long; when it has been going down, hold it short.
          No prediction of news, no opinion: the price itself is the signal.
        </p>
        <p>
          Most trends fizzle out, so the strategy loses small amounts often. It earns its money from the few big moves that run for months, which is why
          trend followers have historically done well in crises such as 2008 and 2022, when other assets struggled.
        </p>
      </Section>
      <Section n={2} title="How the signal is built">
        <p>
          Take two moving averages of the price: a <b className="text-white">fast</b> one (16-day exponential moving average, which reacts quickly) and a{" "}
          <b className="text-white">slow</b> one (64-day, which reacts slowly). When the fast line is above the slow line, prices have recently been rising
          faster than their longer history, so the market is trending up.
        </p>
        <Suspense fallback={<ChartFallback />}>
          <Chart8 />
        </Suspense>
        <p>
          The gap between the lines is then divided by how much the market normally moves in a day, so a $50 gap means the same thing in a calm market and a
          wild one. The result is scaled into a <b className="text-white">forecast</b> between −20 and +20, where an average signal is about ±10.
        </p>
        <Formula>
          forecast = 4.1 × (EWMA16 − EWMA64) ÷ (daily price volatility), capped at ±20
        </Formula>
      </Section>
      <Section n={3} title="How big a position">
        <p>
          You choose the capital and a <b className="text-white">risk target</b>: the annual volatility you are willing to live with (Carver uses 20%). The
          strategy works out how many contracts would give exactly that risk for an average forecast of +10, then scales by the actual forecast. Calmer
          markets get more contracts and wild markets fewer, so each market contributes similar risk.
        </p>
        <Formula>
          contracts = (forecast ÷ 10) × capital × risk target × IDM × weight ÷ (contract size × price × annual volatility)
        </Formula>
        <Suspense fallback={<div className="h-20 animate-pulse rounded-xl bg-white/[0.03]" />}>
          <Example8 />
        </Suspense>
        <p>
          With several markets, each gets an equal share (the <i>weight</i>), and the total is scaled up by a diversification multiplier (<i>IDM</i>)
          because markets that don&apos;t move together reduce overall risk. To avoid trading tiny changes, the position is only adjusted when it drifts
          more than 10% outside its target (a <i>buffer</i>). The strategy checks once a day, after the close.
        </p>
      </Section>
      <Section n={4} title="When it makes and loses money">
        <TwoCol
          good={["A market moves steadily in one direction for weeks or months", "Crises and big repricings (oil shocks, rate hikes, equity crashes)", "Many markets trend at the same time"]}
          bad={["Markets chop sideways and reverse often (each reversal costs a little)", "A trend reverses suddenly and hard before the slow average catches up", "Capital is too small to hold whole contracts, so positions round to zero"]}
        />
      </Section>
      <Section n={5} title="What our backtest showed">
        <Stats
          rows={[
            ["Annual return", "9.7%"],
            ["Volatility", "22%"],
            ["Sharpe", "0.44"],
            ["Max drawdown", "−45%"],
            ["Costs / year", "1.2%"],
            ["Months up", "49%"],
          ]}
          caption="Example run: ES, ZN, CL, BZ, GC and ZC with micros where available, $99k, 20% risk, 2004 to April 2026 (when all six markets have data). Fees and one tick of slippage per contract, rolls charged."
        />
        <p>
          Roughly half of months lose money and drawdowns can be deep and long. That is normal for trend following: the payoff is lumpy and comes from a
          handful of big years.
        </p>
      </Section>
      <Section n={6} title="Risks and data limits">
        <ul className="list-disc space-y-1 pl-5">
          <li>Backtests use WRDS / LSEG Datastream settlement prices (research licence). CME markets end in April 2026.</li>
          <li>Live signals use Yahoo&apos;s continuous front-month prices, which jump at each contract roll; the jump can briefly distort the averages.</li>
          <li>Six markets is a small portfolio. Carver&apos;s own results use dozens, which smooths returns a lot.</li>
          <li>Past results don&apos;t guarantee future ones, and paper fills ignore real-world liquidity.</li>
        </ul>
      </Section>
    </>
  );
}

async function Chart8() {
  await connection();
  const d = await getLearn8();
  if (!d) return <Note tone="warn">Live chart data isn&apos;t available right now.</Note>;
  return (
    <div className="space-y-2">
      <ChartBox title={`S&P 500 futures (${d.symbol}) with the fast and slow averages`} sub={`Last 12 months to ${d.as_of} · Yahoo continuous front month`}>
        <LearnChart
          lines={[
            { title: "Price", color: "rgba(255,255,255,0.55)", data: d.price, width: 1 },
            { title: "Fast (16-day)", color: "#f0b90b", data: d.fast },
            { title: "Slow (64-day)", color: "#60a5fa", data: d.slow },
          ]}
        />
      </ChartBox>
      <ChartBox title="The resulting forecast (−20 … +20)" sub="Green: hold long. Red: hold short. Taller bars mean bigger positions.">
        <LearnChart height={150} lines={[{ title: "Forecast", color: "#34d399", data: d.forecast, histogram: true }]} decimals={1} />
      </ChartBox>
    </div>
  );
}

async function Example8() {
  await connection();
  const d = await getLearn8();
  if (!d) return null;
  const e = d.example;
  return (
    <Note>
      <b>Worked example with today&apos;s numbers.</b> {money(e.capital)} capital, {e.risk * 100}% risk target, one market: Micro S&amp;P 500 (${e.multiplier}{" "}
      per point) at {e.price.toFixed(0)}, with annual volatility of {e.vol_pct.toFixed(0)}%. At a forecast of +10 you would hold {money(e.capital)} ×{" "}
      {e.risk} ÷ ({e.multiplier} × {e.price.toFixed(0)} × {(e.vol_pct / 100).toFixed(2)}) = <b>{e.avg_position.toFixed(2)} contracts</b>. Today&apos;s forecast is{" "}
      <b>{e.forecast.toFixed(1)}</b>, so the ideal position is {e.avg_position.toFixed(2)} × {(e.forecast / 10).toFixed(2)} ={" "}
      <b>{e.position.toFixed(2)}</b>, which rounds to {Math.round(e.position)} contract{Math.abs(Math.round(e.position)) === 1 ? "" : "s"}.
    </Note>
  );
}

// ---------- Strategy 30 ----------

function Learn30Body() {
  return (
    <>
      <Section n={1} title="The idea in one minute">
        <p>
          Every futures market lists several expiries at once: crude oil for delivery in February, in August, next year, and so on. Each has its own price.
          A <b className="text-white">calendar spread</b> buys one expiry and sells another of the same market, so you no longer care whether oil goes up or
          down. You only care whether the near month gets more or less expensive <i>compared with</i> the far month.
        </p>
        <p>
          That gap moves with supply and demand right now. When oil is scarce today, near-month barrels become much dearer than barrels a year out; when
          storage is full, near months get cheap. Those swings trend, and they also pay a steady <b className="text-white">carry</b>, so the strategy applies
          trend and carry rules to the gap itself.
        </p>
      </Section>
      <Section n={2} title="How the spread is built">
        <p>
          For WTI crude the book uses the 2nd and 8th monthly expiries (six months apart). One <b className="text-white">spread unit</b> is long one near
          contract and short one far contract, so its value is simply near price − far price. A <b className="text-white">triplet</b> (butterfly) is +1 near,
          −2 middle, +1 far: it bets on the <i>shape</i> of the curve rather than its slope.
        </p>
        <Suspense fallback={<ChartFallback />}>
          <Chart30 />
        </Suspense>
        <p>
          The history is built only from the prices of individual expiries, never from a continuous series. Every few months the legs roll forward to the
          next pair of expiries (both legs together, a few days before the near one gets close to delivery).
        </p>
      </Section>
      <Section n={3} title="The two signals">
        <p>
          <b className="text-white">Trend</b> (60% of the forecast): four moving-average crossovers, from fast (8 vs 32 days) to slow (64 vs 256), measured on
          the spread. If the near month has been gaining on the far month, go long the spread.
        </p>
        <p>
          <b className="text-white">Carry</b> (40%): compares each leg with the expiry just before it. When nearer contracts trade above later ones
          (backwardation), holding the spread long earns money as time passes and the far leg &ldquo;rolls up&rdquo; towards the near price. Four smoothing
          speeds are blended.
        </p>
        <Formula>forecast = 1.32 × (0.6 × trend + 0.4 × carry), capped at ±20</Formula>
      </Section>
      <Section n={4} title="How big a position">
        <p>
          The same risk-targeting idea as trend following, applied to the spread&apos;s own volatility in dollars. Spreads are much calmer than outright
          prices but also earn less per unit of risk, so Carver uses a lower risk target (10%). Positions are in spread units: 3 units means +3 near and −3
          far. A 10% buffer avoids small trades.
        </p>
        <Formula>units = (forecast ÷ 10) × capital × risk target × IDM × weight ÷ (contract size × spread volatility in price points × 16)</Formula>
        <p>
          Costs matter more here because every unit is two trades. We charge fees on every leg plus half a tick per unit, as if each spread were one combo
          order (how real traders execute them).
        </p>
      </Section>
      <Section n={5} title="When it makes and loses money">
        <TwoCol
          good={["Supply shocks, when near months spike relative to far months", "The curve stays in steady backwardation, paying carry", "Spread moves trend for months"]}
          bad={["Sudden reversals in curve shape, e.g. when a shortage ends", "Thin, sideways spreads (corn here earned almost nothing)", "Costs: every rebalance and roll trades two legs"]}
        />
      </Section>
      <Section n={6} title="What our backtest showed">
        <Stats
          rows={[
            ["Annual return", "5.0%"],
            ["Volatility", "13.5%"],
            ["Sharpe", "0.37"],
            ["Gross Sharpe", "0.56"],
            ["Max drawdown", "−54%"],
            ["Costs / year", "2.5%"],
          ]}
          caption="Spreads in WTI, Brent and corn, $1M, 10% risk, 1974–2026, WRDS individual expiry settlements. Triplets did worse: Sharpe 0.22, max drawdown −86%."
        />
      </Section>
      <Section n={7} title="Risks and data limits">
        <ul className="list-disc space-y-1 pl-5">
          <li>Corn legs (2nd and 4th listed expiry) are our choice; the book gives WTI as its worked example. Brent uses ICE data for the backtest and trades NYMEX Brent (BZ).</li>
          <li>Live leg prices are Yahoo&apos;s delayed quotes for each expiry. Far months trade thinly, so a quote can be hours old.</li>
          <li>The paper account charges full margin on both legs; a real exchange would give a large spread credit.</li>
          <li>Three spread markets is a small portfolio, and long drawdowns are normal.</li>
        </ul>
      </Section>
    </>
  );
}

async function Chart30() {
  await connection();
  const d = await getLearn30();
  if (!d) return <Note tone="warn">Live chart data isn&apos;t available right now.</Note>;
  return (
    <div className="space-y-2">
      <ChartBox title={`WTI crude: ${d.near} (near) and ${d.far} (far)`} sub={`Daily settlements for the last year to ${d.as_of} · Yahoo, individual expiries`}>
        <LearnChart
          lines={[
            { title: `${d.near} near leg`, color: "#f0b90b", data: d.near_price },
            { title: `${d.far} far leg`, color: "#60a5fa", data: d.far_price },
          ]}
        />
      </ChartBox>
      <ChartBox title={`The spread: ${d.near} − ${d.far}`} sub="This line is what the strategy actually trades. Above zero: near month dearer (backwardation).">
        <LearnChart height={180} lines={[{ title: "Spread (near − far)", color: "#34d399", data: d.spread }]} />
      </ChartBox>
      <Note>
        Today {d.near} settled at {d.last.near.toFixed(2)} and {d.far} at {d.last.far.toFixed(2)}, so one spread unit is worth {d.last.spread.toFixed(2)} points ×
        1,000 barrels = {money(d.last.spread * 1000)}. A move in the oil price that lifts both legs equally changes nothing; only the gap matters.
      </Note>
    </div>
  );
}

// ---------- Strategy 27 ----------

function Learn27Body() {
  return (
    <>
      <Section n={1} title="The idea in one minute">
        <p>
          Over a few hours, prices overshoot: a burst of selling pushes the S&amp;P 500 below where it &ldquo;should&rdquo; be, then it drifts back. This
          strategy buys those dips and sells those spikes, aiming to earn a little each time price snaps back to an <b className="text-white">equilibrium</b>{" "}
          level.
        </p>
        <p>
          Plain mean reversion is dangerous: when a real trend starts, buying every dip means buying all the way down. The &ldquo;safer&rdquo; version adds
          two guards: it only trades in the direction of the medium-term trend, and it bets less when volatility is unusually high.
        </p>
      </Section>
      <Section n={2} title="How the signal is built">
        <p>
          The <b className="text-white">equilibrium</b> is a 5-day exponential moving average of daily closing prices up to yesterday. During the day, every
          hour the current price is compared with it. The further below, the stronger the buy signal; the further above, the stronger the sell signal,
          measured in units of the market&apos;s normal daily move.
        </p>
        <Formula>forecast = 20 × M × (equilibrium − price) ÷ (daily price volatility), capped at ±20</Formula>
        <Suspense fallback={<ChartFallback />}>
          <Chart27 />
        </Suspense>
        <p>
          Then the guards: if the 16/64-day trend (the Strategy 8 signal) points the other way, the forecast is set to zero. And <b className="text-white">M</b>{" "}
          (the volatility multiplier) is close to 2 when volatility is low compared with its history and drops towards 0.5 when it is high, so the strategy
          backs off in turbulent markets.
        </p>
      </Section>
      <Section n={3} title="Position size and limit orders">
        <p>
          Position size follows the same risk-targeting formula as the other strategies, but with no buffer. The clever part is execution. Because the
          forecast depends only on price, you can work out in advance the exact price at which you would want one more contract, or one fewer.
        </p>
        <Formula>price for N contracts = equilibrium − N × 10 × daily volatility ÷ (20 × M × average position)</Formula>
        <p>
          So instead of trading at market, the strategy rests a <b className="text-white">one-lot buy limit</b> below the price and a{" "}
          <b className="text-white">one-lot sell limit</b> above it. If price drops to the buy level, it fills, and new orders are placed one step further
          out. Only when the target jumps by more than one contract does it trade at market. Limit fills avoid paying the bid–ask spread, which is what makes
          an hourly strategy affordable at all.
        </p>
        <Note tone="warn">
          This only works if you hold many contracts. With an average position of 2 or 3, each one-lot step is a huge jump in exposure, the grid is too
          coarse, and in our tests the strategy lost money. Carver suggests at least about 10 contracts at an average forecast.
        </Note>
      </Section>
      <Section n={4} title="When it makes and loses money">
        <TwoCol
          good={["Prices wobble around a stable level within the day", "Moves are in the same direction as the bigger trend (buying dips in an uptrend)", "Volatility is normal or low"]}
          bad={["A sharp move keeps going (the trend filter and vol multiplier only partly protect)", "Small accounts: the one-contract grid is too coarse", "Market orders after big jumps: each pays a tick of slippage"]}
        />
      </Section>
      <Section n={5} title="What our backtest showed">
        <Stats
          rows={[
            ["ES at $100k", "−0.75"],
            ["ES at $300k", "+0.05"],
            ["ES at $1M", "+0.36"],
            ["ES at $3M", "+0.42"],
            ["3 markets, $1M", "−0.79"],
            ["Gross, $1M", "+0.33"],
          ]}
          caption="Net Sharpe ratios. Hourly simulation on Yahoo 60-minute bars, July 2024 to April 2026 (about 20 months), daily inputs from WRDS. Limits fill at the limit price when the next hourly close goes through them; market orders pay one tick."
        />
        <p>
          There is a real edge before costs (gross Sharpe was positive in every market at $1M), but costs and coarse sizing eat it unless the account is
          large. Twenty months is a very short test: treat these numbers as a rough check, not evidence.
        </p>
      </Section>
      <Section n={6} title="Risks and data limits">
        <ul className="list-disc space-y-1 pl-5">
          <li>WRDS has no hourly data. The backtest uses Yahoo&apos;s free 60-minute bars (about two years), lined up with exact contract settlements; you can plug in a better hourly CSV later.</li>
          <li>Only S&amp;P 500, 10-year T-note and gold are offered, because their hourly bars line up with settlements within a few basis points.</li>
          <li>Nothing runs in the background: orders refresh every 5 minutes only while the Strategies page is open, and resting limits fill when the paper account next sees the price through them.</li>
          <li>Carver had 8+ years of hourly data and still warns not to trust high backtested Sharpe ratios for this kind of strategy.</li>
        </ul>
      </Section>
    </>
  );
}

async function Chart27() {
  await connection();
  const d = await getLearn27();
  if (!d) return <Note tone="warn">Live chart data isn&apos;t available right now.</Note>;
  const up = d.trend_now > 0;
  return (
    <div className="space-y-2">
      <ChartBox
        title={`S&P 500 futures (${d.symbol}), hourly, with the equilibrium and trading zones`}
        sub={`Last two weeks to ${d.as_of}, New York time · bands assume M = 1 (simplified)`}
      >
        <LearnChart
          height={300}
          lines={[
            { title: "Hourly price", color: "rgba(255,255,255,0.75)", data: d.price, width: 1 },
            { title: "Equilibrium (5-day EWMA)", color: "#f0b90b", data: d.eq },
            { title: "Forecast +10 (buy)", color: "#34d399", data: d.buy10, dashed: true, width: 1 },
            { title: "Forecast +20 (full buy)", color: "#10b981", data: d.buy20, width: 1 },
            { title: "Forecast −10 (sell)", color: "#fb7185", data: d.sell10, dashed: true, width: 1 },
            { title: "Forecast −20 (full sell)", color: "#f43f5e", data: d.sell20, width: 1 },
          ]}
        />
      </ChartBox>
      <Note>
        Right now the 16/64-day trend is <b>{up ? "up" : "down"}</b>, so only the {up ? "green (buy) side below" : "red (sell) side above"} the equilibrium
        is active: {up ? "dips get bought, but rallies are not sold short" : "spikes get sold short, but dips are not bought"}. The equilibrium steps once a
        day because it uses daily closes.
      </Note>
    </div>
  );
}
