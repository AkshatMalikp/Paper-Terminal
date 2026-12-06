// Contract specs for the paper futures desk. Multipliers and ticks follow CME Group specs.
// Margins are approximate per-contract dollar figures in the range CME has used recently;
// real margins change often, so treat them as illustrative.

export type FuturesCategory = "Equity index" | "Energy" | "Metals" | "Agriculture" | "Rates" | "FX";

export interface FuturesContract {
  symbol: string; // contract root, e.g. ES
  name: string;
  category: FuturesCategory;
  exchange: "CME" | "CBOT" | "NYMEX" | "COMEX";
  yahoo: string; // continuous front-month symbol on Yahoo Finance
  multiplier: number; // $ per 1.00 point
  tick: number; // minimum price move
  decimals: number; // how many decimals to show
  initialMargin: number; // $ per contract to open
  maintenanceMargin: number; // $ per contract to keep open
  months: string; // listed contract months (CME month codes)
  proxy: { etf: string; ratio: number }; // fallback when no futures quote: etf price × ratio
  fee: number; // $ per contract per side (commission + exchange fees, simplified)
  micro?: boolean;
  root?: string; // set on a single-expiry contract (e.g. CLG27): its root, e.g. CL
  expiry?: string; // YYYY-MM of a single-expiry contract
}

export const CONTRACTS: FuturesContract[] = [
  { symbol: "ES", name: "E-mini S&P 500", category: "Equity index", exchange: "CME", yahoo: "ES=F", multiplier: 50, tick: 0.25, decimals: 2, initialMargin: 25_300, maintenanceMargin: 23_000, months: "HMUZ", proxy: { etf: "SPY", ratio: 10.1 }, fee: 2.25 },
  { symbol: "MES", name: "Micro E-mini S&P 500", category: "Equity index", exchange: "CME", yahoo: "MES=F", multiplier: 5, tick: 0.25, decimals: 2, initialMargin: 2_530, maintenanceMargin: 2_300, months: "HMUZ", proxy: { etf: "SPY", ratio: 10.1 }, fee: 0.62, micro: true },
  { symbol: "NQ", name: "E-mini Nasdaq-100", category: "Equity index", exchange: "CME", yahoo: "NQ=F", multiplier: 20, tick: 0.25, decimals: 2, initialMargin: 36_300, maintenanceMargin: 33_000, months: "HMUZ", proxy: { etf: "QQQ", ratio: 41.2 }, fee: 2.25 },
  { symbol: "MNQ", name: "Micro E-mini Nasdaq-100", category: "Equity index", exchange: "CME", yahoo: "MNQ=F", multiplier: 2, tick: 0.25, decimals: 2, initialMargin: 3_630, maintenanceMargin: 3_300, months: "HMUZ", proxy: { etf: "QQQ", ratio: 41.2 }, fee: 0.62, micro: true },
  { symbol: "YM", name: "E-mini Dow ($5)", category: "Equity index", exchange: "CBOT", yahoo: "YM=F", multiplier: 5, tick: 1, decimals: 0, initialMargin: 15_400, maintenanceMargin: 14_000, months: "HMUZ", proxy: { etf: "DIA", ratio: 100.5 }, fee: 2.25 },
  { symbol: "RTY", name: "E-mini Russell 2000", category: "Equity index", exchange: "CME", yahoo: "RTY=F", multiplier: 50, tick: 0.1, decimals: 1, initialMargin: 9_900, maintenanceMargin: 9_000, months: "HMUZ", proxy: { etf: "IWM", ratio: 10.05 }, fee: 2.25 },
  { symbol: "CL", name: "Crude Oil (WTI)", category: "Energy", exchange: "NYMEX", yahoo: "CL=F", multiplier: 1_000, tick: 0.01, decimals: 2, initialMargin: 6_600, maintenanceMargin: 6_000, months: "FGHJKMNQUVXZ", proxy: { etf: "USO", ratio: 0.9 }, fee: 2.4 },
  { symbol: "MCL", name: "Micro WTI Crude Oil", category: "Energy", exchange: "NYMEX", yahoo: "MCL=F", multiplier: 100, tick: 0.01, decimals: 2, initialMargin: 660, maintenanceMargin: 600, months: "FGHJKMNQUVXZ", proxy: { etf: "USO", ratio: 0.9 }, fee: 0.7, micro: true },
  { symbol: "NG", name: "Natural Gas (Henry Hub)", category: "Energy", exchange: "NYMEX", yahoo: "NG=F", multiplier: 10_000, tick: 0.001, decimals: 3, initialMargin: 4_400, maintenanceMargin: 4_000, months: "FGHJKMNQUVXZ", proxy: { etf: "UNG", ratio: 0.25 }, fee: 2.4 },
  { symbol: "BZ", name: "Brent Crude Oil", category: "Energy", exchange: "NYMEX", yahoo: "BZ=F", multiplier: 1_000, tick: 0.01, decimals: 2, initialMargin: 6_600, maintenanceMargin: 6_000, months: "FGHJKMNQUVXZ", proxy: { etf: "BNO", ratio: 1.53 }, fee: 2.4 },
  { symbol: "GC", name: "Gold", category: "Metals", exchange: "COMEX", yahoo: "GC=F", multiplier: 100, tick: 0.1, decimals: 1, initialMargin: 22_000, maintenanceMargin: 20_000, months: "GJMQVZ", proxy: { etf: "GLD", ratio: 10.9 }, fee: 2.4 },
  { symbol: "MGC", name: "Micro Gold", category: "Metals", exchange: "COMEX", yahoo: "MGC=F", multiplier: 10, tick: 0.1, decimals: 1, initialMargin: 2_200, maintenanceMargin: 2_000, months: "GJMQVZ", proxy: { etf: "GLD", ratio: 10.9 }, fee: 0.7, micro: true },
  { symbol: "SI", name: "Silver", category: "Metals", exchange: "COMEX", yahoo: "SI=F", multiplier: 5_000, tick: 0.005, decimals: 3, initialMargin: 22_000, maintenanceMargin: 20_000, months: "HKNUZ", proxy: { etf: "SLV", ratio: 1.08 }, fee: 2.4 },
  { symbol: "HG", name: "Copper", category: "Metals", exchange: "COMEX", yahoo: "HG=F", multiplier: 25_000, tick: 0.0005, decimals: 4, initialMargin: 7_700, maintenanceMargin: 7_000, months: "HKNUZ", proxy: { etf: "CPER", ratio: 0.17 }, fee: 2.4 },
  { symbol: "ZC", name: "Corn (cents/bu)", category: "Agriculture", exchange: "CBOT", yahoo: "ZC=F", multiplier: 50, tick: 0.25, decimals: 2, initialMargin: 1_400, maintenanceMargin: 1_250, months: "HKNUZ", proxy: { etf: "CORN", ratio: 26.5 }, fee: 2.4 },
  { symbol: "ZN", name: "10-Year T-Note", category: "Rates", exchange: "CBOT", yahoo: "ZN=F", multiplier: 1_000, tick: 0.015625, decimals: 4, initialMargin: 2_200, maintenanceMargin: 2_000, months: "HMUZ", proxy: { etf: "IEF", ratio: 1.17 }, fee: 1.6 },
  { symbol: "ZB", name: "30-Year T-Bond", category: "Rates", exchange: "CBOT", yahoo: "ZB=F", multiplier: 1_000, tick: 0.03125, decimals: 4, initialMargin: 4_400, maintenanceMargin: 4_000, months: "HMUZ", proxy: { etf: "TLT", ratio: 1.3 }, fee: 1.6 },
  { symbol: "6E", name: "Euro FX", category: "FX", exchange: "CME", yahoo: "6E=F", multiplier: 125_000, tick: 0.00005, decimals: 5, initialMargin: 2_750, maintenanceMargin: 2_500, months: "HMUZ", proxy: { etf: "FXE", ratio: 0.0109 }, fee: 2.2 },
];

export const CATEGORIES: FuturesCategory[] = ["Equity index", "Energy", "Metals", "Agriculture", "Rates", "FX"];

const MONTH_CODES = "FGHJKMNQUVXZ";
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const BY_SYMBOL = new Map(CONTRACTS.map((c) => [c.symbol, c]));

// Yahoo suffixes for individual expiries, e.g. CLG27.NYM
const YAHOO_EXCHANGE: Record<FuturesContract["exchange"], string> = { CME: "CME", CBOT: "CBT", NYMEX: "NYM", COMEX: "CMX" };
const EXPIRY_RE = /^([A-Z0-9]{1,3})([FGHJKMNQUVXZ])(\d{2})$/;
const expiryCache = new Map<string, FuturesContract | null>();

/**
 * A single listed expiry, e.g. "CLG27" = WTI crude, February 2027. Calendar-spread strategies
 * trade these (one leg per expiry); everything else trades the continuous front month (the root).
 * Specs and margins are the root's; the price comes from Yahoo's quote for that expiry.
 */
export function getExpiryContract(symbol: string): FuturesContract | null {
  const s = symbol.toUpperCase();
  if (expiryCache.has(s)) return expiryCache.get(s)!;
  let out: FuturesContract | null = null;
  const m = EXPIRY_RE.exec(s);
  const root = m ? BY_SYMBOL.get(m[1]!) : undefined;
  if (m && root && root.months.includes(m[2]!)) {
    const month = MONTH_CODES.indexOf(m[2]!);
    const year = 2000 + Number(m[3]);
    out = {
      ...root,
      symbol: s,
      name: `${root.name} ${MONTH_NAMES[month]} ${year}`,
      yahoo: `${root.symbol}${m[2]}${m[3]}.${YAHOO_EXCHANGE[root.exchange]}`,
      root: root.symbol,
      expiry: `${year}-${String(month + 1).padStart(2, "0")}`,
    };
  }
  expiryCache.set(s, out);
  return out;
}

export const getContract = (symbol: string) => BY_SYMBOL.get(symbol.toUpperCase()) ?? getExpiryContract(symbol);
export const isExpirySymbol = (symbol: string) => !BY_SYMBOL.has(symbol.toUpperCase()) && getExpiryContract(symbol) !== null;

export const tickValue = (c: FuturesContract) => c.tick * c.multiplier;

/** Rounds a price to the contract's tick grid. */
export const roundToTick = (c: FuturesContract, price: number) => Math.round(price / c.tick) * c.tick;

/**
 * The listed month this continuous price most likely tracks (e.g. "ESH7 · Mar 2027").
 * Simplified: equity/rates/FX roll in the expiry month's second week, energy a month ahead.
 */
export function frontMonth(c: FuturesContract, now = new Date()) {
  if (c.expiry) {
    const [y, mo] = c.expiry.split("-").map(Number);
    return { code: c.symbol, label: `${MONTH_NAMES[mo! - 1]} ${y}` };
  }
  const y = now.getUTCFullYear();
  let m = now.getUTCMonth(); // 0-11
  if (c.category === "Energy") m += 1; // CL front expires around the 20th of the prior month
  else if (now.getUTCDate() > 10) m += 1; // past roll week, use the next listed month
  for (let i = 0; i < 24; i++) {
    const mm = (m + i) % 12;
    const yy = y + Math.floor((m + i) / 12);
    if (c.months.includes(MONTH_CODES[mm]!)) {
      return { code: `${c.symbol}${MONTH_CODES[mm]}${String(yy).slice(-1)}`, label: `${MONTH_NAMES[mm]} ${yy}` };
    }
  }
  return { code: c.symbol, label: "" };
}

export function formatPrice(c: FuturesContract, v: number) {
  return v.toLocaleString("en-US", { minimumFractionDigits: c.decimals, maximumFractionDigits: c.decimals });
}
