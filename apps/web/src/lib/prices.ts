// Latest prices for filling paper orders and valuing positions.
import { alpaca, alpacaHeaders, DATA, feed, getTicker, knownNames } from "./market";

export interface LivePrice {
  price: number;
  prevClose: number | null;
  source: "alpaca" | "sample";
}

/** Latest trade price per symbol (one batched request with Alpaca). */
export async function getLastPrices(symbols: string[]): Promise<Record<string, LivePrice>> {
  const unique = [...new Set(symbols.map((s) => s.toUpperCase()))];
  if (!unique.length) return {};
  const headers = alpacaHeaders();
  if (headers) {
    try {
      const snaps = await alpaca<
        Record<string, { latestTrade?: { p: number }; dailyBar?: { c: number }; prevDailyBar?: { c: number } } | null>
      >(`${DATA}/v2/stocks/snapshots?symbols=${unique.map(encodeURIComponent).join(",")}&feed=${feed()}`, headers);
      const out: Record<string, LivePrice> = {};
      for (const s of unique) {
        const snap = snaps[s];
        const price = snap?.latestTrade?.p ?? snap?.dailyBar?.c;
        if (price !== undefined) out[s] = { price, prevClose: snap?.prevDailyBar?.c ?? null, source: "alpaca" };
      }
      return out;
    } catch (err) {
      console.warn("[prices] Alpaca failed:", (err as Error).message);
      return {};
    }
  }
  const out: Record<string, LivePrice> = {};
  for (const s of unique) {
    if (!knownNames.has(s)) continue;
    const t = await getTicker(s);
    if (t) out[s] = { price: t.summary.price, prevClose: t.summary.price - t.summary.change, source: "sample" };
  }
  return out;
}

/** Whether the US market is open right now (Alpaca clock; weekday 9:30-16:00 ET guess without keys). */
export async function isMarketOpen(): Promise<boolean> {
  const headers = alpacaHeaders();
  if (headers) {
    try {
      const clock = await alpaca<{ is_open: boolean }>("https://paper-api.alpaca.markets/v2/clock", headers);
      return clock.is_open;
    } catch {
      /* fall through */
    }
  }
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" })
      .formatToParts(new Date())
      .map((x) => [x.type, x.value]),
  );
  const mins = Number(p.hour) * 60 + Number(p.minute);
  return !["Sat", "Sun"].includes(p.weekday!) && mins >= 570 && mins < 960;
}
