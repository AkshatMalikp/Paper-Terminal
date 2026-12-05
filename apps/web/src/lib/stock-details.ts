// Everything the ticker page shows under the chart, loaded in one go.
import type { Bar } from "@paper/core";
import { alpaca, alpacaHeaders, DATA, feed, getBars, knownNames, TRADING } from "./market";

export interface StockDetails {
  symbol: string;
  source: "alpaca" | "sample";
  now: number;
  asset: {
    name: string;
    exchange: string;
    tradable: boolean;
    shortable: boolean;
    marginable: boolean;
    fractionable: boolean;
    easyToBorrow: boolean;
    hasOptions: boolean;
  } | null;
  quote: {
    last: number;
    open: number;
    high: number;
    low: number;
    prevClose: number;
    volume: number;
    vwap: number | null;
    tradeCount: number | null;
    bid: number | null;
    ask: number | null;
    bidSize: number | null;
    askSize: number | null;
    updatedAt: string | null;
  } | null;
  stats: { high52: number; low52: number; avgVolume30: number; volatility30: number | null } | null;
  performance: { label: string; pct: number | null }[];
  technicals: {
    sma20: number | null;
    sma50: number | null;
    sma200: number | null;
    rsi14: number | null;
    trend: "bullish" | "bearish" | null; // 20 above / below 50
    lastCross: { type: "golden" | "death"; date: string } | null;
  } | null;
  news: { id: string; headline: string; summary: string; url: string; source: string; createdAt: string }[];
  trades: { time: string; price: number; size: number; exchange: string }[];
  dividends: { exDate: string; payDate: string | null; amount: number; special: boolean }[];
  splits: { exDate: string; from: number; to: number; kind: "forward" | "reverse" }[];
}

const EXCHANGES: Record<string, string> = {
  V: "IEX", Q: "Nasdaq", N: "NYSE", P: "NYSE Arca", Z: "Cboe BZX", K: "Cboe EDGX", D: "FINRA ADF", A: "NYSE American",
};

// ---------- indicators ----------

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function smaAt(closes: number[], period: number, end = closes.length) {
  return end >= period ? avg(closes.slice(end - period, end)) : null;
}

function rsi(closes: number[], period = 14) {
  if (closes.length <= period) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  return loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
}

function technicals(bars: Bar[]): StockDetails["technicals"] {
  const closes = bars.map((b) => b.close);
  if (closes.length < 20) return null;
  const sma20 = smaAt(closes, 20);
  const sma50 = smaAt(closes, 50);
  let lastCross: NonNullable<StockDetails["technicals"]>["lastCross"] = null;
  for (let i = closes.length; i > 50 && !lastCross; i--) {
    const f = smaAt(closes, 20, i)!, s = smaAt(closes, 50, i)!;
    const fp = smaAt(closes, 20, i - 1)!, sp = smaAt(closes, 50, i - 1)!;
    if (fp <= sp && f > s) lastCross = { type: "golden", date: bars[i - 1]!.time };
    else if (fp >= sp && f < s) lastCross = { type: "death", date: bars[i - 1]!.time };
  }
  return {
    sma20,
    sma50,
    sma200: smaAt(closes, 200),
    rsi14: rsi(closes),
    trend: sma20 !== null && sma50 !== null ? (sma20 > sma50 ? "bullish" : "bearish") : null,
    lastCross,
  };
}

function performance(bars: Bar[], last: number): StockDetails["performance"] {
  const lastTime = bars.length ? Date.parse(bars.at(-1)!.time) : 0;
  const closeOnOrBefore = (ms: number) => {
    for (let i = bars.length - 1; i >= 0; i--) if (Date.parse(bars[i]!.time) <= ms) return bars[i]!.close;
    return null;
  };
  const pct = (base: number | null) => (base ? ((last - base) / base) * 100 : null);
  const ytdStart = Date.UTC(new Date(lastTime).getUTCFullYear(), 0, 1) - 1;
  const days = (n: number) => lastTime - n * 86_400_000;
  return [
    { label: "1 week", pct: pct(closeOnOrBefore(days(7))) },
    { label: "1 month", pct: pct(closeOnOrBefore(days(30))) },
    { label: "3 months", pct: pct(closeOnOrBefore(days(91))) },
    { label: "6 months", pct: pct(closeOnOrBefore(days(182))) },
    { label: "Year to date", pct: pct(closeOnOrBefore(ytdStart)) },
    { label: "1 year", pct: pct(closeOnOrBefore(days(365))) },
  ];
}

function stats(bars: Bar[]): StockDetails["stats"] {
  const year = bars.filter((b) => Date.parse(b.time) >= Date.parse(bars.at(-1)!.time) - 365 * 86_400_000);
  if (!year.length) return null;
  const last30 = bars.slice(-30);
  const rets = last30.slice(1).map((b, i) => Math.log(b.close / last30[i]!.close));
  const mean = rets.length ? avg(rets) : 0;
  const sd = rets.length > 1 ? Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / (rets.length - 1)) : null;
  return {
    high52: Math.max(...year.map((b) => b.high)),
    low52: Math.min(...year.map((b) => b.low)),
    avgVolume30: avg(last30.map((b) => b.volume)),
    volatility30: sd === null ? null : sd * Math.sqrt(252) * 100,
  };
}

// ---------- loaders ----------

interface Snapshot {
  latestTrade?: { p: number; t: string };
  latestQuote?: { bp: number; ap: number; bs: number; as: number; t: string };
  dailyBar?: { o: number; h: number; l: number; c: number; v: number; vw?: number; n?: number };
  prevDailyBar?: { c: number };
}

const settle = async <T>(p: Promise<T>, fallback: T) => {
  try {
    return await p;
  } catch (err) {
    console.warn("[details]", (err as Error).message);
    return fallback;
  }
};

export async function getStockDetails(symbol: string): Promise<StockDetails | null> {
  const sym = symbol.toUpperCase();
  const now = Date.now();
  const daily = await getBars(sym, "1Y"); // ~15 months of daily bars
  if (!daily) return null;
  const bars = daily.bars;
  const headers = daily.source === "alpaca" ? alpacaHeaders() : null;

  const base = {
    symbol: sym,
    source: daily.source,
    now,
    stats: bars.length ? stats(bars) : null,
    technicals: technicals(bars),
  };

  if (!headers) {
    // Sample mode: what can be derived from the generated bars.
    const last = bars.at(-1);
    const prev = bars.at(-2);
    return {
      ...base,
      asset: null,
      quote: last
        ? {
            last: last.close, open: last.open, high: last.high, low: last.low, prevClose: prev?.close ?? last.open,
            volume: last.volume, vwap: null, tradeCount: null, bid: null, ask: null, bidSize: null, askSize: null, updatedAt: null,
          }
        : null,
      performance: last ? performance(bars, last.close) : [],
      news: [],
      trades: [],
      dividends: [],
      splits: [],
    };
  }

  const fiveYearsAgo = new Date(now - 5 * 365 * 86_400_000).toISOString().slice(0, 10);
  const [asset, snap, news, actions] = await Promise.all([
    settle(alpaca<Record<string, unknown>>(`${TRADING}/v2/assets/${encodeURIComponent(sym)}`, headers), null),
    settle(alpaca<Snapshot>(`${DATA}/v2/stocks/${encodeURIComponent(sym)}/snapshot?feed=${feed()}`, headers), null),
    settle(
      alpaca<{ news: { id: number; headline: string; summary: string; url: string; source: string; created_at: string }[] }>(
        `${DATA}/v1beta1/news?symbols=${encodeURIComponent(sym)}&limit=15&sort=desc`,
        headers,
      ),
      { news: [] },
    ),
    settle(
      alpaca<{
        corporate_actions: {
          cash_dividends?: { ex_date: string; payable_date?: string; rate: number; special?: boolean }[];
          forward_splits?: { ex_date: string; old_rate: number; new_rate: number }[];
          reverse_splits?: { ex_date: string; old_rate: number; new_rate: number }[];
        };
      }>(`${DATA}/v1/corporate-actions?symbols=${encodeURIComponent(sym)}&start=${fiveYearsAgo}&limit=1000`, headers),
      { corporate_actions: {} },
    ),
  ]);

  // Trades from the latest session (the snapshot tells us which day that was).
  const sessionStart = snap?.latestTrade?.t ? snap.latestTrade.t.slice(0, 10) + "T00:00:00Z" : null;
  const tradesRes = sessionStart
    ? await settle(
        alpaca<{ trades: { t: string; p: number; s: number; x: string }[] | null }>(
          `${DATA}/v2/stocks/${encodeURIComponent(sym)}/trades?start=${sessionStart}&limit=50&sort=desc&feed=${feed()}`,
          headers,
        ),
        { trades: null },
      )
    : { trades: null };

  const d = snap?.dailyBar;
  const last = snap?.latestTrade?.p ?? d?.c ?? bars.at(-1)?.close ?? null;
  const q = snap?.latestQuote;
  const attrs = (asset?.attributes as string[] | undefined) ?? [];
  const ca = actions.corporate_actions;

  return {
    ...base,
    asset: asset
      ? {
          name: String(asset.name ?? knownNames.get(sym) ?? sym),
          exchange: String(asset.exchange ?? ""),
          tradable: Boolean(asset.tradable),
          shortable: Boolean(asset.shortable),
          marginable: Boolean(asset.marginable),
          fractionable: Boolean(asset.fractionable),
          easyToBorrow: Boolean(asset.easy_to_borrow),
          hasOptions: attrs.includes("has_options"),
        }
      : null,
    quote:
      d && last !== null
        ? {
            last,
            open: d.o,
            high: d.h,
            low: d.l,
            prevClose: snap?.prevDailyBar?.c ?? d.o,
            volume: d.v,
            vwap: d.vw ?? null,
            tradeCount: d.n ?? null,
            // IEX quotes outside market hours can be very wide; hide obviously stale spreads.
            bid: q && q.bp > 0 ? q.bp : null,
            ask: q && q.ap > 0 ? q.ap : null,
            bidSize: q?.bs ?? null,
            askSize: q?.as ?? null,
            updatedAt: snap?.latestTrade?.t ?? null,
          }
        : null,
    performance: last !== null ? performance(bars, last) : [],
    news: news.news.map((n) => ({
      id: String(n.id),
      headline: n.headline,
      summary: n.summary,
      url: n.url,
      source: n.source,
      createdAt: n.created_at,
    })),
    trades: (tradesRes.trades ?? []).map((t) => ({ time: t.t, price: t.p, size: t.s, exchange: EXCHANGES[t.x] ?? t.x })),
    dividends: (ca.cash_dividends ?? [])
      .map((x) => ({ exDate: x.ex_date, payDate: x.payable_date ?? null, amount: x.rate, special: Boolean(x.special) }))
      .sort((a, b) => b.exDate.localeCompare(a.exDate)),
    splits: [
      ...(ca.forward_splits ?? []).map((x) => ({ exDate: x.ex_date, from: x.old_rate, to: x.new_rate, kind: "forward" as const })),
      ...(ca.reverse_splits ?? []).map((x) => ({ exDate: x.ex_date, from: x.old_rate, to: x.new_rate, kind: "reverse" as const })),
    ].sort((a, b) => b.exDate.localeCompare(a.exDate)),
  };
}
