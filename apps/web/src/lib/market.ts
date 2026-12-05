// Server-side market data for public pages. Uses Alpaca when keys are set,
// otherwise deterministic sample data so the UI works out of the box.
import type { Bar } from "@paper/core";
import { RANGE_CONFIG, type ChartRange } from "./timeframes";
import { POPULAR_TICKERS } from "./tickers";

export type DataSource = "alpaca" | "sample";

export interface TickerSummary {
  symbol: string;
  name: string | null;
  price: number;
  change: number;
  changePct: number;
  volume: number;
  /** Recent daily closes, oldest first, for sparklines. */
  spark?: number[];
}

export const DATA = "https://data.alpaca.markets";
export const TRADING = "https://paper-api.alpaca.markets";

export function alpacaHeaders(): HeadersInit | null {
  const id = process.env.ALPACA_API_KEY_ID;
  const secret = process.env.ALPACA_API_SECRET_KEY;
  return id && secret ? { "APCA-API-KEY-ID": id, "APCA-API-SECRET-KEY": secret } : null;
}

export const feed = () => process.env.ALPACA_DATA_FEED || "iex";

export async function alpaca<T>(url: string, headers: HeadersInit): Promise<T> {
  const res = await fetch(url, { headers, cache: "no-store" });
  if (!res.ok) throw new Error(`Alpaca ${res.status} on ${new URL(url).pathname}`);
  return res.json() as Promise<T>;
}

// ---------- names ----------

export const knownNames = new Map(POPULAR_TICKERS.map((t) => [t.symbol, t.name]));
let assetCache: { at: number; list: { symbol: string; name: string }[] } | null = null;

/** Active, tradable US equities from Alpaca, cached in memory for a day. */
export async function alpacaAssets(headers: HeadersInit) {
  if (assetCache && Date.now() - assetCache.at < 86_400_000) return assetCache.list;
  const raw = await alpaca<{ symbol: string; name: string; tradable: boolean }[]>(
    `${TRADING}/v2/assets?status=active&asset_class=us_equity`,
    headers,
  );
  const list = raw.filter((a) => a.tradable).map(({ symbol, name }) => ({ symbol, name }));
  assetCache = { at: Date.now(), list };
  for (const a of list) if (!knownNames.has(a.symbol)) knownNames.set(a.symbol, a.name);
  return list;
}

// ---------- sample data ----------

function hash(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Deterministic random walk per symbol, so a ticker always looks the same. */
export function sampleBarsFor(symbol: string, days = 180): Bar[] {
  let seed = hash(symbol);
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  let price = 20 + (hash(symbol + "p") % 480);
  const bars: Bar[] = [];
  const end = Date.UTC(2026, 11, 4);
  for (let i = days - 1; i >= 0; i--) {
    const open = price;
    const close = Math.max(1, open * (1 + (rand() - 0.48) * 0.04));
    const high = Math.max(open, close) * (1 + rand() * 0.01);
    const low = Math.min(open, close) * (1 - rand() * 0.01);
    bars.push({
      symbol,
      time: new Date(end - i * 86_400_000).toISOString(),
      open,
      high,
      low,
      close,
      volume: Math.round(5e6 + rand() * 6e7),
    });
    price = close;
  }
  return bars;
}

function sampleSummary(symbol: string): TickerSummary {
  const bars = sampleBarsFor(symbol);
  const [prev, last] = [bars[bars.length - 2]!, bars[bars.length - 1]!];
  return {
    symbol,
    name: knownNames.get(symbol) ?? null,
    price: last.close,
    change: last.close - prev.close,
    changePct: ((last.close - prev.close) / prev.close) * 100,
    volume: last.volume,
    spark: bars.slice(-30).map((b) => b.close),
  };
}

// ---------- public API ----------

interface Snapshot {
  latestTrade?: { p: number };
  dailyBar?: { c: number; v: number };
  prevDailyBar?: { c: number };
}

async function snapshots(symbols: string[], headers: HeadersInit): Promise<TickerSummary[]> {
  const url = `${DATA}/v2/stocks/snapshots?symbols=${symbols.map(encodeURIComponent).join(",")}&feed=${feed()}`;
  const snaps = await alpaca<Record<string, Snapshot | null>>(url, headers);
  return symbols.flatMap((symbol) => {
    const s = snaps[symbol];
    const price = s?.latestTrade?.p ?? s?.dailyBar?.c;
    if (!s || price === undefined) return [];
    const prev = s.prevDailyBar?.c ?? price;
    return [
      {
        symbol,
        name: knownNames.get(symbol) ?? null,
        price,
        change: price - prev,
        changePct: prev ? ((price - prev) / prev) * 100 : 0,
        volume: s.dailyBar?.v ?? 0,
      },
    ];
  });
}

/** Last ~30 daily closes per symbol, best effort. */
async function sparklines(symbols: string[], headers: HeadersInit): Promise<Record<string, number[]>> {
  try {
    const start = new Date(Date.now() - 50 * 86_400_000).toISOString();
    const url = `${DATA}/v2/stocks/bars?symbols=${symbols.map(encodeURIComponent).join(",")}&timeframe=1Day&start=${start}&feed=${feed()}&limit=10000`;
    const { bars } = await alpaca<{ bars: Record<string, { c: number }[]> }>(url, headers);
    return Object.fromEntries(Object.entries(bars).map(([s, b]) => [s, b.slice(-30).map((x) => x.c)]));
  } catch {
    return {};
  }
}

/** Top 10 most active US stocks by volume today. */
export async function getTopTickers(): Promise<{ source: DataSource; items: TickerSummary[] }> {
  const headers = alpacaHeaders();
  if (headers) {
    try {
      await alpacaAssets(headers).catch(() => null); // names, best effort
      const { most_actives } = await alpaca<{ most_actives: { symbol: string }[] }>(
        `${DATA}/v1beta1/screener/stocks/most-actives?by=volume&top=10`,
        headers,
      );
      const symbols = most_actives.map((m) => m.symbol);
      const [items, sparks] = await Promise.all([snapshots(symbols, headers), sparklines(symbols, headers)]);
      for (const item of items) item.spark = sparks[item.symbol];
      if (items.length) return { source: "alpaca", items };
    } catch (err) {
      console.warn("[market] falling back to sample data:", (err as Error).message);
    }
  }
  const items = POPULAR_TICKERS.slice(0, 10)
    .map((t) => sampleSummary(t.symbol))
    .sort((a, b) => b.volume - a.volume);
  return { source: "sample", items };
}

/** Symbol prefix matches first, then name matches. */
export async function searchTickers(query: string, limit = 8) {
  const q = query.trim().toUpperCase();
  if (!q) return [];
  const headers = alpacaHeaders();
  let list = POPULAR_TICKERS;
  if (headers) list = await alpacaAssets(headers).catch(() => POPULAR_TICKERS);
  const bySymbol = list.filter((t) => t.symbol.startsWith(q));
  bySymbol.sort((a, b) => a.symbol.length - b.symbol.length || a.symbol.localeCompare(b.symbol));
  const byName = list.filter((t) => !t.symbol.startsWith(q) && t.name.toUpperCase().includes(q));
  return [...bySymbol, ...byName].slice(0, limit);
}

/** Intraday sample walk ending at the last daily sample close, during 9:30-16:00 New York weekdays. */
function sampleSeries(symbol: string, range: ChartRange): Bar[] {
  const cfg = RANGE_CONFIG[range];
  if (!cfg.intraday) return sampleBarsFor(symbol, Math.round(cfg.fetchDays * 0.69));
  const lastClose = sampleBarsFor(symbol).at(-1)!.close;
  let seed = hash(symbol + range);
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const perDay = Math.floor(390 / cfg.barMinutes);
  const tradingDays = Math.round(cfg.fetchDays * 0.69);
  // walk backwards from the last close so the series ends where the daily data ends
  const closes: number[] = [lastClose];
  const n = perDay * tradingDays;
  const vol = 0.0025 * Math.sqrt(cfg.barMinutes / 5);
  for (let i = 1; i < n; i++) closes.unshift(closes[0]! / (1 + (rand() - 0.5) * vol * 2));
  const bars: Bar[] = [];
  const day = new Date(Date.UTC(2026, 11, 4)); // last sample session (a Friday)
  let k = n - 1;
  for (let d = 0; d < tradingDays && k >= 0; ) {
    const dow = day.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      for (let b = perDay - 1; b >= 0 && k >= 0; b--, k--) {
        const t = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 14, 30) + b * cfg.barMinutes * 60_000;
        const close = closes[k]!;
        const open = k > 0 ? closes[k - 1]! : close;
        bars.push({
          symbol,
          time: new Date(t).toISOString(),
          open,
          high: Math.max(open, close) * (1 + rand() * vol * 0.5),
          low: Math.min(open, close) * (1 - rand() * vol * 0.5),
          close,
          volume: Math.round((2e5 + rand() * 1.5e6) * (cfg.barMinutes / 5)),
        });
      }
      d++;
    }
    day.setUTCDate(day.getUTCDate() - 1);
  }
  return bars.reverse();
}

/** Candles for a chart timeframe, oldest first. */
export async function getBars(symbol: string, range: ChartRange): Promise<{ source: DataSource; bars: Bar[] } | null> {
  const sym = symbol.toUpperCase();
  if (!/^[A-Z.]{1,10}$/.test(sym)) return null;
  const cfg = RANGE_CONFIG[range];
  const headers = alpacaHeaders();
  if (headers) {
    try {
      const start = new Date(Date.now() - cfg.fetchDays * 86_400_000).toISOString();
      const bars: Bar[] = [];
      let pageToken: string | undefined;
      do {
        const url = new URL(`${DATA}/v2/stocks/${encodeURIComponent(sym)}/bars`);
        url.searchParams.set("timeframe", cfg.alpaca);
        url.searchParams.set("start", start);
        url.searchParams.set("feed", feed());
        url.searchParams.set("limit", "10000");
        url.searchParams.set("adjustment", "all"); // split- and dividend-adjusted, so returns are comparable
        if (pageToken) url.searchParams.set("page_token", pageToken);
        const body = await alpaca<{
          bars: { t: string; o: number; h: number; l: number; c: number; v: number }[] | null;
          next_page_token: string | null;
        }>(url.toString(), headers);
        for (const b of body.bars ?? [])
          bars.push({ symbol: sym, time: b.t, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v });
        pageToken = body.next_page_token ?? undefined;
      } while (pageToken && bars.length < 50_000);
      return { source: "alpaca", bars };
    } catch (err) {
      console.warn("[market] bars falling back to sample data:", (err as Error).message);
    }
  }
  if (!knownNames.has(sym)) return null;
  return { source: "sample", bars: sampleSeries(sym, range) };
}

/** Latest quote for one ticker, or null if the symbol is unknown. */
export async function getTicker(symbol: string): Promise<{ source: DataSource; summary: TickerSummary } | null> {
  const sym = symbol.toUpperCase();
  if (!/^[A-Z.]{1,10}$/.test(sym)) return null;
  const headers = alpacaHeaders();
  if (headers) {
    try {
      await alpacaAssets(headers).catch(() => null);
      const [summary] = await snapshots([sym], headers);
      return summary ? { source: "alpaca", summary } : null;
    } catch (err) {
      console.warn("[market] falling back to sample data:", (err as Error).message);
    }
  }
  if (!knownNames.has(sym)) return null; // sample mode only knows the popular list
  return { source: "sample", summary: sampleSummary(sym) };
}
