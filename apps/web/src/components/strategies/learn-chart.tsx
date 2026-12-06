"use client";

import { ColorType, createChart, HistogramSeries, LineSeries, LineStyle, type Time } from "lightweight-charts";
import { useEffect, useRef } from "react";

export interface ChartLine {
  title: string;
  color: string;
  data: { time: string | number; value: number }[];
  dashed?: boolean;
  width?: 1 | 2 | 3;
  histogram?: boolean; // coloured green above zero, red below
}

export function LearnChart({ lines, height = 260, decimals = 2 }: { lines: ChartLine[]; height?: number; decimals?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const intraday = typeof lines[0]?.data[0]?.time === "number";
    const chart = createChart(ref.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "rgba(255,255,255,0.5)", fontSize: 11 },
      grid: { vertLines: { color: "rgba(255,255,255,0.04)" }, horzLines: { color: "rgba(255,255,255,0.04)" } },
      rightPriceScale: { borderColor: "rgba(255,255,255,0.1)" },
      timeScale: { borderColor: "rgba(255,255,255,0.1)", timeVisible: intraday, secondsVisible: false },
      handleScroll: false,
      handleScale: false,
    });
    const fmt = { type: "price" as const, precision: decimals, minMove: 1 / 10 ** decimals };
    for (const l of lines) {
      const data = l.data.map((p) => ({ time: p.time as Time, value: p.value }));
      if (l.histogram) {
        const s = chart.addSeries(HistogramSeries, { priceFormat: fmt, lastValueVisible: false, priceLineVisible: false });
        s.setData(data.map((p) => ({ ...p, color: p.value >= 0 ? "rgba(52,211,153,0.6)" : "rgba(251,113,133,0.6)" })));
      } else {
        const s = chart.addSeries(LineSeries, {
          color: l.color,
          lineWidth: l.width ?? 2,
          lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid,
          priceFormat: fmt,
          lastValueVisible: false,
          priceLineVisible: false,
        });
        s.setData(data);
      }
    }
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [lines, decimals]);
  return (
    <div>
      <div ref={ref} style={{ height }} className="w-full" />
      <div className="mt-1 flex flex-wrap gap-3 px-1 text-[11px] text-white/50">
        {lines.map((l) => (
          <span key={l.title} className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4" style={{ background: l.histogram ? "linear-gradient(90deg,#34d399,#fb7185)" : l.color, opacity: l.dashed ? 0.7 : 1 }} />
            {l.title}
          </span>
        ))}
      </div>
    </div>
  );
}
