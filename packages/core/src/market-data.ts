import type { Bar, Quote } from "./types";

export type Timeframe = "1Min" | "1Day";

/**
 * Every market data source (Alpaca first) sits behind this interface,
 * so a provider can be swapped when free-tier limits change.
 */
export interface MarketDataProvider {
  getBars(symbol: string, timeframe: Timeframe, from: Date, to: Date): Promise<Bar[]>;
  subscribeQuotes(symbols: string[], onQuote: (q: Quote) => void): () => void;
}
