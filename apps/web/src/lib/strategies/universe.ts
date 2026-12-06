// The strategies users can backtest and deploy, and the markets each can trade. The maths for
// every strategy lives in Python (../../strategies/carver); this file only describes them.
import { getContract, type FuturesContract } from "../futures/contracts";

export type StrategyId = "carver_s8" | "carver_s27" | "carver_s30";

export interface StrategyMarket {
  key: string;
  label: string;
  data: string; // series code in data-pipeline/config/instruments.csv
  contracts: string[]; // platform contract symbols, largest first (calendar spreads: the root)
  note?: string;
}

export interface StrategyDef {
  id: StrategyId;
  number: number;
  name: string;
  short: string; // used to tag orders, e.g. "Strategy 27"
  source: string;
  summary: string;
  tags: string[];
  markets: StrategyMarket[];
  cadence: "daily" | "intraday";
  risk: { min: number; max: number; default: number; hint: string };
  defaultMicro: "small-accounts" | "always";
  commands: { backtest: string; signal: string };
  structures?: { id: string; label: string; hint: string }[];
  dataNote: string; // shown under backtest results
  costsNote: string;
  howItRuns: string;
  caveats?: string[];
}

const S8_MARKETS: StrategyMarket[] = [
  { key: "ES", label: "S&P 500", data: "ES", contracts: ["ES", "MES"] },
  { key: "ZN", label: "10-Year T-Note", data: "ZN", contracts: ["ZN"] },
  { key: "CL", label: "WTI Crude Oil", data: "CL", contracts: ["CL", "MCL"] },
  { key: "BZ", label: "Brent Crude Oil", data: "BRN", contracts: ["BZ"], note: "Backtest uses ICE Brent; trades NYMEX Brent (BZ)" },
  { key: "GC", label: "Gold", data: "GC", contracts: ["GC", "MGC"] },
  { key: "ZC", label: "Corn", data: "ZC", contracts: ["ZC"] },
];

export const STRATEGIES: StrategyDef[] = [
  {
    id: "carver_s8",
    number: 8,
    name: "Fast Trend Following",
    short: "Strategy 8",
    source: "Strategy 8 · Robert Carver, Advanced Futures Trading Strategies",
    summary:
      "Goes long markets in an uptrend and short markets in a downtrend, using the gap between a 16-day and a 64-day exponential moving average. Positions are sized so each market contributes similar risk, aiming for your chosen annual volatility.",
    tags: ["EWMAC 16/64", "Long & short", "Vol targeted", "Daily rebalance", "Python engine"],
    markets: S8_MARKETS,
    cadence: "daily",
    risk: { min: 5, max: 40, default: 20, hint: "Carver uses 20%. Lower is calmer; higher swings harder." },
    defaultMicro: "small-accounts",
    commands: { backtest: "backtest", signal: "signal" },
    dataNote: "daily settlement prices · costs = fees + 1 tick slippage per contract, rolls charged",
    costsNote: "",
    howItRuns:
      "Once per weekday, the first time you open this page, the Python engine reads the latest completed daily closes, recomputes each forecast and target, and trades only the contracts that moved outside their buffer. Live signals use Yahoo's continuous front-month prices, which are not roll-adjusted.",
  },
  {
    id: "carver_s30",
    number: 30,
    name: "Calendar Spreads",
    short: "Strategy 30",
    source: "Strategy 30 · Robert Carver, Advanced Futures Trading Strategies",
    summary:
      "Trades the price gap between two expiries of the same market (long a near month, short a far month, or the reverse), not the market's direction. Trend and carry rules (strategies 9 and 10) are applied to that spread, built only from individual expiry settlements.",
    tags: ["Spread: near − far", "Trend + carry", "Market-neutral legs", "Daily rebalance", "Python engine"],
    markets: [
      { key: "CL", label: "WTI Crude Oil", data: "CL", contracts: ["CL"], note: "Legs: 2nd and 8th monthly expiry (book)" },
      { key: "BZ", label: "Brent Crude Oil", data: "BRN", contracts: ["BZ"], note: "Legs: 2nd and 8th expiry · backtest ICE Brent, trades NYMEX BZ" },
      { key: "ZC", label: "Corn", data: "ZC", contracts: ["ZC"], note: "Legs: 2nd and 4th listed expiry (our choice)" },
    ],
    cadence: "daily",
    risk: { min: 2, max: 25, default: 10, hint: "Carver uses 10% for spreads: they are noisier relative to their returns." },
    defaultMicro: "small-accounts",
    commands: { backtest: "backtest30", signal: "signal30" },
    structures: [
      { id: "spread", label: "Spread", hint: "One unit = +1 near, −1 far" },
      { id: "triplet", label: "Triplet", hint: "One unit = +1, −2, +1 across three expiries (butterfly)" },
    ],
    dataNote: "individual expiry settlements only (no continuous series)",
    costsNote: "Costs per spread unit: fees on every leg + half a tick for one combo order; rolls move all legs and cost two such trades.",
    howItRuns:
      "Once per weekday, the first time you open this page, Python rebuilds each spread from the exact expiries it trades (WRDS history, then Yahoo's prices for those listed expiries), recomputes trend and carry, and trades every leg to its target. When the legs roll to new expiries, the old legs are closed and the new ones opened in the same run.",
    caveats: [
      "Live leg prices are Yahoo's delayed quotes for each listed expiry (e.g. CLQ27). Far months trade thinly, so a quote can be stale.",
      "The paper account charges full outright margin on every leg; a real exchange gives large spread credits.",
    ],
  },
  {
    id: "carver_s27",
    number: 27,
    name: "Safer Fast Mean Reversion",
    short: "Strategy 27",
    source: "Strategy 27 · Robert Carver, Advanced Futures Trading Strategies",
    summary:
      "Buys hourly dips below a 5-day equilibrium price and sells rallies above it, but only in the direction of the medium-term trend and with smaller bets when volatility is unusually high. Trades with resting one-lot limit orders.",
    tags: ["Hourly prices", "Trend filter", "Vol multiplier", "Limit orders", "Python engine"],
    markets: [
      { key: "ES", label: "S&P 500", data: "ES", contracts: ["MES", "ES"] },
      { key: "ZN", label: "10-Year T-Note", data: "ZN", contracts: ["ZN"] },
      { key: "GC", label: "Gold", data: "GC", contracts: ["MGC", "GC"] },
    ],
    cadence: "intraday",
    risk: { min: 5, max: 40, default: 20, hint: "Carver uses 20%." },
    defaultMicro: "always",
    commands: { backtest: "backtest27", signal: "signal27" },
    dataNote: "Yahoo 60-minute bars (about 20 months) · daily inputs from WRDS settlements · limit fills at the limit, market orders 1 tick slippage",
    costsNote: "",
    howItRuns:
      "While this page is open (and at most every 5 minutes, during CME trading hours), Python recomputes the equilibrium and forecast from the latest price, cancels this strategy's resting orders and places new ones: a market order when the target is more than one contract away, otherwise a one-lot buy limit below and a one-lot sell limit above. Resting limits fill when the paper account next sees the price through them.",
    caveats: [
      "There is no hourly data in WRDS. The backtest uses Yahoo's free 60-minute bars, about 20 months, so it is a short, rough check, not evidence.",
      "It needs many contracts per market to work: the one-lot limit grid is too coarse otherwise. In testing ES lost money at $100k and only broke even near $300k.",
      "Nothing runs in the background: orders are only refreshed while you have this page open.",
    ],
  },
];

export const getStrategy = (id: string) => STRATEGIES.find((s) => s.id === id) ?? null;

/** Strategy 8, kept for older imports. */
export const STRATEGY = STRATEGIES[0]!;
export const STRATEGY_MARKETS = S8_MARKETS;

export interface InstrumentChoice {
  symbol: string;
  data: string;
}

export function marketForContract(symbol: string, def: StrategyDef = STRATEGY) {
  return def.markets.find((m) => m.contracts.includes(symbol)) ?? null;
}

/** Validates a list of contract symbols for a strategy: known contracts, at most one per market. */
export function resolveChoices(
  def: StrategyDef,
  symbols: string[],
): { ok: true; choices: (InstrumentChoice & { c: FuturesContract })[] } | { ok: false; message: string } {
  const seen = new Set<string>();
  const out: (InstrumentChoice & { c: FuturesContract })[] = [];
  for (const s of symbols) {
    const m = marketForContract(s, def);
    const c = getContract(s);
    if (!m || !c) return { ok: false, message: `${s} is not available for ${def.short}.` };
    if (seen.has(m.key)) return { ok: false, message: `Pick either the full-size or the micro ${m.label} contract, not both.` };
    seen.add(m.key);
    out.push({ symbol: c.symbol, data: m.data, c });
  }
  if (!out.length) return { ok: false, message: "Pick at least one market." };
  return { ok: true, choices: out };
}
