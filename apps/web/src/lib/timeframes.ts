// Chart timeframes shared by the server (data) and the client (buttons).
export const TIMEFRAMES = ["1D", "1W", "1M", "3M", "1Y"] as const;
export type ChartRange = (typeof TIMEFRAMES)[number];

export const isChartRange = (v: string): v is ChartRange => (TIMEFRAMES as readonly string[]).includes(v);

/**
 * barMinutes: candle size. visibleDays: what the chart shows first.
 * fetchDays: extra history so the 20/50 averages are warmed up and you can scroll back.
 */
export const RANGE_CONFIG: Record<ChartRange, { alpaca: string; barMinutes: number; visibleDays: number; fetchDays: number; intraday: boolean }> = {
  "1D": { alpaca: "5Min", barMinutes: 5, visibleDays: 1, fetchDays: 6, intraday: true },
  "1W": { alpaca: "30Min", barMinutes: 30, visibleDays: 7, fetchDays: 21, intraday: true },
  "1M": { alpaca: "1Hour", barMinutes: 60, visibleDays: 31, fetchDays: 60, intraday: true },
  "3M": { alpaca: "1Day", barMinutes: 1440, visibleDays: 92, fetchDays: 180, intraday: false },
  "1Y": { alpaca: "1Day", barMinutes: 1440, visibleDays: 366, fetchDays: 450, intraday: false },
};
