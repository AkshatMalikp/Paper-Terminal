import type { Bar } from "@paper/core";

/** Deterministic placeholder bars so the chart renders before Alpaca is wired up. */
export function sampleBars(symbol = "DEMO", days = 120): Bar[] {
  const bars: Bar[] = [];
  let price = 100;
  const start = Date.UTC(2026, 0, 2);
  for (let i = 0; i < days; i++) {
    const drift = Math.sin(i / 9) * 1.2 + Math.cos(i / 4) * 0.6;
    const open = price;
    const close = Math.max(1, open + drift);
    bars.push({
      symbol,
      time: new Date(start + i * 86_400_000).toISOString(),
      open,
      high: Math.max(open, close) + 0.8,
      low: Math.min(open, close) - 0.8,
      close,
      volume: 1_000_000,
    });
    price = close;
  }
  return bars;
}
