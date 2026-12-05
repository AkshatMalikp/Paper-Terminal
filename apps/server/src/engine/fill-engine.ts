import type { OrderRequest, Quote } from "@paper/core";

export interface FillDecision {
  fill: boolean;
  price?: number;
}

/**
 * Decides whether an open order fills against a quote.
 * Market orders fill at last trade plus slippage; limit orders fill when price crosses.
 * Persisting fills and updating positions comes in phase 2.
 */
export function decideFill(order: OrderRequest, quote: Quote, slippageBps = 5): FillDecision {
  const slip = quote.last * (slippageBps / 10_000);
  if (order.type === "market") {
    return { fill: true, price: order.side === "buy" ? quote.last + slip : quote.last - slip };
  }
  const limit = order.limitPrice!;
  if (order.side === "buy" && quote.last <= limit) return { fill: true, price: Math.min(limit, quote.last) };
  if (order.side === "sell" && quote.last >= limit) return { fill: true, price: Math.max(limit, quote.last) };
  return { fill: false };
}
