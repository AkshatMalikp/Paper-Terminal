// Chart data for the strategy Learn pages, computed in Python (carver/learn.py) from Yahoo's
// delayed prices and cached here so the pages stay fast.
import { runStrategyEngine } from "./python";

export type Pt = { time: string | number; value: number };

export interface Learn8 {
  symbol: string;
  as_of: string;
  price: Pt[];
  fast: Pt[];
  slow: Pt[];
  forecast: Pt[];
  example: { capital: number; risk: number; multiplier: number; price: number; vol_pct: number; avg_position: number; forecast: number; position: number };
}

export interface Learn30 {
  as_of: string;
  near: string;
  far: string;
  near_price: Pt[];
  far_price: Pt[];
  spread: Pt[];
  last: { near: number; far: number; spread: number; months_apart: number };
}

export interface Learn27 {
  symbol: string;
  as_of: string;
  price: Pt[];
  eq: Pt[];
  buy10: Pt[];
  sell10: Pt[];
  buy20: Pt[];
  sell20: Pt[];
  trend_now: number;
}

const cache = new Map<string, { at: number; data: unknown }>();

async function cached<T>(command: string, ttlMs: number): Promise<T | null> {
  const hit = cache.get(command);
  if (hit && Date.now() - hit.at < ttlMs) return hit.data as T;
  try {
    const data = await runStrategyEngine<T>(command, {}, 60_000);
    cache.set(command, { at: Date.now(), data });
    return data;
  } catch (e) {
    console.error("[strategies] learn data failed", command, e);
    return (hit?.data as T) ?? null;
  }
}

export const getLearn8 = () => cached<Learn8>("learn8", 6 * 3600_000);
export const getLearn30 = () => cached<Learn30>("learn30", 6 * 3600_000);
export const getLearn27 = () => cached<Learn27>("learn27", 15 * 60_000);
