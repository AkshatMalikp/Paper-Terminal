// Domain types shared by the web app and the server.

export type Side = "buy" | "sell";
export type OrderType = "market" | "limit";
export type TimeInForce = "day" | "gtc";
export type OrderStatus = "open" | "filled" | "cancelled" | "rejected";

export interface Bar {
  symbol: string;
  time: string; // ISO timestamp of bar open
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Quote {
  symbol: string;
  time: string;
  bid: number;
  ask: number;
  last: number;
}

export interface Position {
  symbol: string;
  qty: number;
  avgCost: number;
}

export interface OrderRequest {
  symbol: string;
  side: Side;
  type: OrderType;
  qty: number;
  limitPrice?: number;
  timeInForce: TimeInForce;
  strategyId?: string;
}
