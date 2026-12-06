// Futures prices. Primary: Yahoo Finance's free (delayed, unofficial) chart endpoint for the
// continuous front month. Fallback: a simulated price derived from an ETF proxy, clearly labelled.
import type { Bar } from "@paper/core";
import { getBars } from "../market";
import { getLastPrices } from "../prices";
import type { ChartRange } from "../timeframes";
import { CONTRACTS, getContract, roundToTick, type FuturesContract } from "./contracts";

export type FuturesSource = "yahoo" | "proxy";

export interface FuturesQuote {
  symbol: string;
  price: number;
  prevClose: number | null;
  change: number;
  changePct: number;
  high: number | null;
  low: number | null;
  volume: number | null;
  spark: number[];
  source: FuturesSource;
  asOf: string | null; // ISO time of the last trade Yahoo reports
}

interface YahooChart {
  meta: {
    regularMarketPrice?: number;
    chartPreviousClose?: number;
    previousClose?: number;
    regularMarketDayHigh?: number;
    regularMarketDayLow?: number;
    regularMarketVolume?: number;
    regularMarketTime?: number;
  };
  timestamp?: number[];
  indicators: { quote: { open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] }[] };
}

const UA = { "User-Agent": "Mozilla/5.0 (paper-terminal)" };

async function yahooChart(symbol: string, interval: string, range: string): Promise<YahooChart | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
    const res = await fetch(url, { headers: UA, cache: "no-store", signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const body = (await res.json()) as { chart?: { result?: YahooChart[] } };
    return body.chart?.result?.[0] ?? null;
  } catch {
    return null;
  }
}

function toBars(symbol: string, chart: YahooChart): Bar[] {
  const ts = chart.timestamp ?? [];
  const q = chart.indicators.quote[0];
  if (!q) return [];
  const bars: Bar[] = [];
  ts.forEach((t, i) => {
    const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
    if (o == null || h == null || l == null || c == null) return;
    bars.push({ symbol, time: new Date(t * 1000).toISOString(), open: o, high: h, low: l, close: c, volume: q.volume[i] ?? 0 });
  });
  return bars;
}

// ---------- quotes ----------

let quoteCache: { at: number; quotes: Record<string, FuturesQuote> } | null = null;
const QUOTE_TTL = 30_000;

async function yahooQuote(c: FuturesContract): Promise<FuturesQuote | null> {
  const chart = await yahooChart(c.yahoo, "15m", "1d");
  const price = chart?.meta.regularMarketPrice;
  if (!chart || !price) return null;
  const prev = chart.meta.chartPreviousClose ?? chart.meta.previousClose ?? null;
  const spark = toBars(c.symbol, chart).map((b) => b.close);
  return {
    symbol: c.symbol,
    price,
    prevClose: prev,
    change: prev ? price - prev : 0,
    changePct: prev ? ((price - prev) / prev) * 100 : 0,
    high: chart.meta.regularMarketDayHigh ?? null,
    low: chart.meta.regularMarketDayLow ?? null,
    volume: chart.meta.regularMarketVolume ?? null,
    spark,
    source: "yahoo",
    asOf: chart.meta.regularMarketTime ? new Date(chart.meta.regularMarketTime * 1000).toISOString() : null,
  };
}

/** Quotes for every listed contract (or a subset), cached for 30 seconds. */
export async function getFuturesQuotes(symbols?: string[]): Promise<Record<string, FuturesQuote>> {
  const now = Date.now();
  if (!quoteCache || now - quoteCache.at > QUOTE_TTL) {
    const results = await Promise.all(CONTRACTS.map((c) => yahooQuote(c)));
    const quotes: Record<string, FuturesQuote> = {};
    const missing: FuturesContract[] = [];
    CONTRACTS.forEach((c, i) => {
      const q = results[i];
      if (q) quotes[c.symbol] = q;
      else missing.push(c);
    });
    if (missing.length) {
      const etf = await getLastPrices(missing.map((c) => c.proxy.etf));
      for (const c of missing) {
        const p = etf[c.proxy.etf];
        if (!p) continue;
        const price = roundToTick(c, p.price * c.proxy.ratio);
        const prev = p.prevClose ? p.prevClose * c.proxy.ratio : null;
        quotes[c.symbol] = {
          symbol: c.symbol,
          price,
          prevClose: prev,
          change: prev ? price - prev : 0,
          changePct: prev ? ((price - prev) / prev) * 100 : 0,
          high: null,
          low: null,
          volume: null,
          spark: [],
          source: "proxy",
          asOf: null,
        };
      }
    }
    // Only cache a result that has something in it.
    if (Object.keys(quotes).length) quoteCache = { at: now, quotes };
    else return {};
  }
  const all = quoteCache.quotes;
  if (!symbols) return all;
  return Object.fromEntries(symbols.map((s) => s.toUpperCase()).filter((s) => all[s]).map((s) => [s, all[s]!]));
}

export async function getFuturesQuote(symbol: string) {
  return (await getFuturesQuotes([symbol]))[symbol.toUpperCase()] ?? null;
}

// ---------- bars ----------

const YAHOO_RANGE: Record<ChartRange, { interval: string; range: string }> = {
  "1D": { interval: "5m", range: "5d" },
  "1W": { interval: "30m", range: "1mo" },
  "1M": { interval: "60m", range: "3mo" },
  "3M": { interval: "1d", range: "6mo" },
  "1Y": { interval: "1d", range: "2y" },
};

export async function getFuturesBars(symbol: string, range: ChartRange): Promise<{ source: FuturesSource; bars: Bar[] } | null> {
  const c = getContract(symbol);
  if (!c) return null;
  const { interval, range: r } = YAHOO_RANGE[range];
  const chart = await yahooChart(c.yahoo, interval, r);
  const bars = chart ? toBars(c.symbol, chart) : [];
  if (bars.length > 1) return { source: "yahoo", bars };

  const etf = await getBars(c.proxy.etf, range);
  if (!etf) return null;
  const k = c.proxy.ratio;
  return {
    source: "proxy",
    bars: etf.bars.map((b) => ({ ...b, symbol: c.symbol, open: b.open * k, high: b.high * k, low: b.low * k, close: b.close * k })),
  };
}
