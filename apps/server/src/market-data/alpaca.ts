import type { Bar, MarketDataProvider, Quote, Timeframe } from "@paper/core";

const DATA_URL = "https://data.alpaca.markets/v2";

interface AlpacaBar {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** Alpaca free Basic plan: IEX feed, 200 REST calls/min, 30 WebSocket symbols. */
export class AlpacaProvider implements MarketDataProvider {
  constructor(
    private keyId: string,
    private secret: string,
    private feed = "iex",
  ) {}

  static fromEnv(): AlpacaProvider | null {
    const { ALPACA_API_KEY_ID, ALPACA_API_SECRET_KEY, ALPACA_DATA_FEED } = process.env;
    if (!ALPACA_API_KEY_ID || !ALPACA_API_SECRET_KEY) return null;
    return new AlpacaProvider(ALPACA_API_KEY_ID, ALPACA_API_SECRET_KEY, ALPACA_DATA_FEED || "iex");
  }

  async getBars(symbol: string, timeframe: Timeframe, from: Date, to: Date): Promise<Bar[]> {
    const url = new URL(`${DATA_URL}/stocks/${encodeURIComponent(symbol)}/bars`);
    url.searchParams.set("timeframe", timeframe);
    url.searchParams.set("start", from.toISOString());
    url.searchParams.set("end", to.toISOString());
    url.searchParams.set("feed", this.feed);
    url.searchParams.set("limit", "10000");

    const res = await fetch(url, {
      headers: { "APCA-API-KEY-ID": this.keyId, "APCA-API-SECRET-KEY": this.secret },
    });
    if (!res.ok) throw new Error(`Alpaca bars ${res.status}: ${await res.text()}`);
    const body = (await res.json()) as { bars: AlpacaBar[] | null };
    return (body.bars ?? []).map((b) => ({
      symbol,
      time: b.t,
      open: b.o,
      high: b.h,
      low: b.l,
      close: b.c,
      volume: b.v,
    }));
  }

  subscribeQuotes(_symbols: string[], _onQuote: (q: Quote) => void): () => void {
    // TODO(phase 1): connect to wss://stream.data.alpaca.markets/v2/iex
    throw new Error("Alpaca quote streaming is not implemented yet");
  }
}
