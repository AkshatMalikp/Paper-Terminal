import type { Bar } from "../types";
import type { Strategy } from "./types";

export function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i]!;
  return sum / period;
}

/**
 * Long-only moving-average crossover: buy when the fast SMA crosses above the slow SMA,
 * sell when it crosses back below. Bars must be oldest first.
 */
export function smaCrossover(params = { fast: 20, slow: 50 }): Strategy {
  return {
    id: "sma-crossover",
    params,
    onBar(bars: Bar[], position) {
      if (bars.length < params.slow + 1) return "hold";
      const closes = bars.map((b) => b.close);
      const prev = closes.slice(0, -1);
      const fastNow = sma(closes, params.fast)!;
      const slowNow = sma(closes, params.slow)!;
      const fastPrev = sma(prev, params.fast)!;
      const slowPrev = sma(prev, params.slow)!;

      const holding = position !== null && position.qty > 0;
      if (!holding && fastPrev <= slowPrev && fastNow > slowNow) return "buy";
      if (holding && fastPrev >= slowPrev && fastNow < slowNow) return "sell";
      return "hold";
    },
  };
}
