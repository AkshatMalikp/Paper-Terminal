import type { Bar, Position } from "../types";

export type Signal = "buy" | "sell" | "hold";

export interface Strategy {
  id: string; // "sma-crossover"
  params: Record<string, number>; // { fast: 20, slow: 50 }
  onBar(bars: Bar[], position: Position | null): Signal;
}
