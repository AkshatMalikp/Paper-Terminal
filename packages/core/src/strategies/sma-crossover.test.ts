import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bar } from "../types";
import { sma, smaCrossover } from "./sma-crossover";

const bars = (closes: number[]): Bar[] =>
  closes.map((close, i) => ({
    symbol: "TEST",
    time: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    open: close,
    high: close,
    low: close,
    close,
    volume: 0,
  }));

test("sma averages the last n values", () => {
  assert.equal(sma([1, 2, 3, 4], 2), 3.5);
  assert.equal(sma([1], 2), null);
});

test("buys on an upward cross and holds otherwise", () => {
  const s = smaCrossover({ fast: 2, slow: 4 });
  // falling, then a sharp rise pushes the fast average over the slow one
  assert.equal(s.onBar(bars([10, 9, 8, 7, 6]), null), "hold");
  assert.equal(s.onBar(bars([10, 9, 8, 7, 6, 12]), null), "buy");
});

test("sells on a downward cross only when holding", () => {
  const s = smaCrossover({ fast: 2, slow: 4 });
  const series = bars([5, 6, 7, 8, 9, 3]);
  assert.equal(s.onBar(series, null), "hold");
  assert.equal(s.onBar(series, { symbol: "TEST", qty: 10, avgCost: 8 }), "sell");
});
