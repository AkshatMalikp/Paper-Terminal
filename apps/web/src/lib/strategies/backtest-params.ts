// Pure helpers shared by the app and the saved-backtests script: validate backtest settings,
// build the Python payload, and the key a saved result is stored under. No database, no Next.js.
import { getStrategy, marketForContract, resolveChoices, type StrategyId } from "./universe";

export interface BacktestParams {
  strategy?: StrategyId; // default carver_s8
  capital: number;
  riskTarget: number;
  symbols: string[];
  structure?: string; // carver_s30: spread | triplet
}

export function validateParams(p: BacktestParams) {
  const def = getStrategy(p.strategy ?? "carver_s8");
  if (!def) return { ok: false as const, message: "Unknown strategy." };
  const capital = Number(p.capital);
  const riskTarget = Number(p.riskTarget);
  if (!Number.isFinite(capital) || capital < 10_000 || capital > 100_000_000) return { ok: false as const, message: "Capital must be between $10,000 and $100,000,000." };
  if (!Number.isFinite(riskTarget) || riskTarget < def.risk.min / 100 - 1e-9 || riskTarget > def.risk.max / 100 + 1e-9) {
    return { ok: false as const, message: `Risk target must be between ${def.risk.min}% and ${def.risk.max}%.` };
  }
  let structure: string | undefined;
  if (def.structures) {
    structure = p.structure ?? def.structures[0]!.id;
    if (!def.structures.some((s) => s.id === structure)) return { ok: false as const, message: "Pick spread or triplet." };
  }
  const r = resolveChoices(def, (p.symbols ?? []).map(String));
  if (!r.ok) return r;
  return { ok: true as const, def, capital, riskTarget, structure, choices: r.choices };
}

export type ValidParams = Extract<ReturnType<typeof validateParams>, { ok: true }>;

export function basePayload(v: ValidParams) {
  return {
    capital: v.capital,
    risk_target: v.riskTarget,
    ...(v.structure ? { structure: v.structure } : {}),
    instruments: v.choices.map(({ symbol, data, c }) => ({ symbol, data, multiplier: c.multiplier, tick: c.tick, fee: c.fee })),
  };
}

/** Identity of a backtest: same key, same result. */
export function savedKey(v: ValidParams) {
  const symbols = v.choices.map((c) => c.symbol).sort();
  const markets = v.choices.map((c) => marketForContract(c.symbol, v.def)!.key).sort();
  return {
    key: [v.def.id, v.structure ?? "", Math.round(v.capital), v.riskTarget.toFixed(4), symbols.join(",")].join("|"),
    symbols: symbols.join(","),
    markets: markets.join(","),
  };
}
