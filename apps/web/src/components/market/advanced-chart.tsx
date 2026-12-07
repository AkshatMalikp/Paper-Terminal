"use client";

import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  type IChartApi,
  type ISeriesApi,
  LineSeries,
  LineStyle,
  type MouseEventParams,
  type Time,
  createChart,
} from "lightweight-charts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Bar } from "@paper/core";
import { type ChartRange, RANGE_CONFIG, TIMEFRAMES } from "@/lib/timeframes";
import { compact } from "./format";

const UP = "#34d399";
const DOWN = "#fb7185";
const MA = [
  { period: 20, color: "#fbbf24", label: "MA 20" },
  { period: 50, color: "#a78bfa", label: "MA 50" },
] as const;

// ---------- time helpers: show candles in New York (exchange) time ----------

const nyParts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Seconds since epoch, shifted so the chart's UTC axis reads as New York wall time. */
function nyWallSeconds(iso: string) {
  const p = Object.fromEntries(nyParts.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!) / 1000;
}

const nyDate = (iso: string) => {
  const p = Object.fromEntries(nyParts.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};

function sma(bars: Bar[], period: number) {
  const out: { i: number; value: number }[] = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i]!.close;
    if (i >= period) sum -= bars[i - period]!.close;
    if (i >= period - 1) out.push({ i, value: sum / period });
  }
  return out;
}

interface Readout {
  bar: Bar;
  prevClose: number | null;
  ma: (number | null)[];
}

type ChartSource = "alpaca" | "sample" | "yahoo" | "proxy";
const SOURCE_LABEL: Record<ChartSource, string> = {
  alpaca: "Alpaca IEX",
  sample: "sample data",
  yahoo: "Yahoo Finance (delayed)",
  proxy: "simulated from ETF proxy",
};

export function AdvancedChart({
  symbol,
  initialRange,
  initialBars,
  initialSource,
  barsUrl = "/api/market/bars",
  decimals = 2,
}: {
  symbol: string;
  initialRange: ChartRange;
  initialBars: Bar[];
  initialSource: ChartSource;
  /** Endpoint that takes ?symbol=&range= and returns { source, bars }. */
  barsUrl?: string;
  decimals?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<{
    candles: ISeriesApi<"Candlestick">;
    volume: ISeriesApi<"Histogram">;
    ma: ISeriesApi<"Line">[];
  } | null>(null);

  const [range, setRange] = useState<ChartRange>(initialRange);
  const [data, setData] = useState({ range: initialRange, bars: initialBars, source: initialSource });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMa, setShowMa] = useState([true, true]);
  const [hover, setHover] = useState<Readout | null>(null);

  const cfg = RANGE_CONFIG[data.range];
  const price = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const toTime = useCallback(
    (b: Bar) => (cfg.intraday ? (nyWallSeconds(b.time) as Time) : (nyDate(b.time) as Time)),
    [cfg.intraday],
  );

  // Derived series, keyed by bar index.
  const derived = useMemo(() => {
    const times = data.bars.map(toTime);
    const index = new Map(times.map((t, i) => [String(t), i]));
    const mas = MA.map((m) => sma(data.bars, m.period));
    const maAt = MA.map((_, k) => {
      const arr = new Array<number | null>(data.bars.length).fill(null);
      for (const p of mas[k]!) arr[p.i] = p.value;
      return arr;
    });
    return { times, index, mas, maAt };
  }, [data.bars, toTime]);

  // Index of the first bar in the initially visible window.
  const firstVisible = useMemo(() => {
    const bars = data.bars;
    if (!bars.length) return 0;
    const last = bars.at(-1)!;
    if (data.range === "1D") {
      const day = nyDate(last.time);
      const i = bars.findIndex((b) => nyDate(b.time) === day);
      return i < 0 ? 0 : i;
    }
    const cutoff = Date.parse(last.time) - cfg.visibleDays * 86_400_000;
    const i = bars.findIndex((b) => Date.parse(b.time) >= cutoff);
    return i < 0 ? 0 : i;
  }, [data.bars, data.range, cfg.visibleDays]);

  const readoutFor = useCallback(
    (i: number): Readout | null => {
      const bar = data.bars[i];
      if (!bar) return null;
      return { bar, prevClose: data.bars[i - 1]?.close ?? null, ma: derived.maAt.map((a) => a[i] ?? null) };
    },
    [data.bars, derived.maAt],
  );

  // Create the chart once.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "rgba(255,255,255,0.55)",
        fontFamily: "var(--font-geist-mono), ui-monospace, monospace",
        panes: { separatorColor: "rgba(255,255,255,0.08)", separatorHoverColor: "rgba(255,255,255,0.15)" },
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.04)" },
        horzLines: { color: "rgba(255,255,255,0.04)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "rgba(255,255,255,0.25)", style: LineStyle.Dashed, labelBackgroundColor: "#1e2433" },
        horzLine: { color: "rgba(255,255,255,0.25)", style: LineStyle.Dashed, labelBackgroundColor: "#1e2433" },
      },
      rightPriceScale: { borderColor: "rgba(255,255,255,0.08)", scaleMargins: { top: 0.08, bottom: 0.05 } },
      timeScale: { borderColor: "rgba(255,255,255,0.08)", rightOffset: 4, minBarSpacing: 2 },
    });
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: UP,
      downColor: DOWN,
      wickUpColor: UP,
      wickDownColor: DOWN,
      borderVisible: false,
      priceLineColor: "rgba(255,255,255,0.35)",
      priceFormat: { type: "price", precision: decimals, minMove: 1 / 10 ** decimals },
    });
    const ma = MA.map((m) =>
      chart.addSeries(LineSeries, {
        color: m.color,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        priceFormat: { type: "price", precision: decimals, minMove: 1 / 10 ** decimals },
      }),
    );
    const volume = chart.addSeries(
      HistogramSeries,
      { priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false },
      1,
    );
    chart.panes()[0]?.setStretchFactor(0.78);
    chart.panes()[1]?.setStretchFactor(0.22);

    chartRef.current = chart;
    seriesRef.current = { candles, volume, ma };
    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [decimals]);

  // Push data whenever it changes.
  useEffect(() => {
    const s = seriesRef.current;
    const chart = chartRef.current;
    if (!s || !chart) return;
    const { times, mas } = derived;
    s.candles.setData(data.bars.map((b, i) => ({ time: times[i]!, open: b.open, high: b.high, low: b.low, close: b.close })));
    s.volume.setData(
      data.bars.map((b, i) => ({
        time: times[i]!,
        value: b.volume,
        color: b.close >= b.open ? "rgba(52,211,153,0.35)" : "rgba(251,113,133,0.35)",
      })),
    );
    s.ma.forEach((line, k) => line.setData(mas[k]!.map((p) => ({ time: times[p.i]!, value: p.value }))));
    chart.applyOptions({
      timeScale: { timeVisible: cfg.intraday, secondsVisible: false },
      localization: {
        timeFormatter: (t: Time) => {
          if (typeof t === "string") return t;
          if (typeof t === "number") {
            const d = new Date(t * 1000);
            return d.toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";
          }
          return `${t.year}-${t.month}-${t.day}`;
        },
      },
    });
    if (times.length) {
      chart.timeScale().setVisibleRange({ from: times[firstVisible]!, to: times.at(-1)! });
    }
  }, [data, derived, firstVisible, cfg.intraday]);

  useEffect(() => {
    seriesRef.current?.ma.forEach((line, k) => line.applyOptions({ visible: showMa[k] }));
  }, [showMa]);

  // Crosshair readout.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const onMove = (param: MouseEventParams<Time>) => {
      if (param.time === undefined) return setHover(null);
      const i = derived.index.get(String(param.time));
      setHover(i === undefined ? null : readoutFor(i));
    };
    chart.subscribeCrosshairMove(onMove);
    return () => chart.unsubscribeCrosshairMove(onMove);
  }, [derived.index, readoutFor]);

  async function selectRange(next: ChartRange) {
    if (next === range) return;
    setRange(next);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${barsUrl}?symbol=${encodeURIComponent(symbol)}&range=${next}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { source: ChartSource; bars: Bar[] };
      setData({ range: next, bars: body.bars, source: body.source });
    } catch {
      setError("Couldn't load that timeframe. Try again.");
      setRange(data.range);
    } finally {
      setLoading(false);
    }
  }

  const shown = hover ?? readoutFor(data.bars.length - 1);
  const first = data.bars[firstVisible];
  const last = data.bars.at(-1);
  const periodChange = first && last ? ((last.close - first.open) / first.open) * 100 : null;

  return (
    <div className="flex h-full flex-col">
      {/* toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="glass-input flex rounded-xl p-1" role="tablist" aria-label="Timeframe">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              role="tab"
              aria-selected={range === tf}
              onClick={() => selectRange(tf)}
              className={`rounded-lg px-3 py-1 font-mono text-xs transition ${
                range === tf ? "bg-white/15 text-white shadow-inner" : "text-white/50 hover:text-white/80"
              }`}
            >
              {tf}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {MA.map((m, k) => (
            <button
              key={m.period}
              onClick={() => setShowMa((s) => s.map((v, j) => (j === k ? !v : v)))}
              aria-pressed={showMa[k]}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-xs transition ${
                showMa[k] ? "border-white/15 bg-white/5 text-white/80" : "border-transparent text-white/30"
              }`}
            >
              <span className="h-0.5 w-3 rounded" style={{ background: m.color }} />
              {m.label}
            </button>
          ))}
          {periodChange !== null && (
            <span
              className={`ml-1 rounded-lg px-2.5 py-1 font-mono text-xs ${
                periodChange >= 0 ? "bg-emerald-400/10 text-emerald-300" : "bg-rose-400/10 text-rose-300"
              }`}
              title="Change over the visible period"
            >
              {data.range} {periodChange >= 0 ? "+" : ""}
              {periodChange.toFixed(2)}%
            </span>
          )}
        </div>
      </div>

      {/* chart + floating OHLC readout */}
      <div className="relative min-h-0 flex-1">
        {shown && (
          <div className="pointer-events-none absolute left-3 top-2 z-10 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px]">
            {(["open", "high", "low", "close"] as const).map((k) => (
              <span key={k} className="text-white/40">
                {k[0]!.toUpperCase()}{" "}
                <span className={shown.bar.close >= shown.bar.open ? "text-emerald-300" : "text-rose-300"}>
                  {price(shown.bar[k])}
                </span>
              </span>
            ))}
            {shown.prevClose !== null && (
              <span className={shown.bar.close >= shown.prevClose ? "text-emerald-300" : "text-rose-300"}>
                {shown.bar.close >= shown.prevClose ? "+" : ""}
                {(((shown.bar.close - shown.prevClose) / shown.prevClose) * 100).toFixed(2)}%
              </span>
            )}
            <span className="text-white/40">
              Vol <span className="text-white/70">{compact(shown.bar.volume)}</span>
            </span>
            {MA.map((m, k) =>
              showMa[k] && shown.ma[k] != null ? (
                <span key={m.period} style={{ color: m.color }}>
                  {m.label} {price(shown.ma[k]!)}
                </span>
              ) : null,
            )}
          </div>
        )}
        <div ref={containerRef} className="absolute inset-0" />
        {loading && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/40 backdrop-blur-[2px]">
            <span className="glass rounded-full px-4 py-1.5 text-xs text-white/70">Loading {range}…</span>
          </div>
        )}
        {!data.bars.length && !loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center text-sm text-white/45">
            No bars for this timeframe
          </div>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-white/10 px-4 py-2 text-[11px] text-white/35">
        <span>
          {cfg.alpaca === "1Day" ? "Daily" : cfg.alpaca.replace("Min", "-minute").replace("1Hour", "Hourly")} candles ·{" "}
          {SOURCE_LABEL[data.source]} · times in New York
        </span>
        {error && <span className="text-rose-300">{error}</span>}
      </div>
    </div>
  );
}
