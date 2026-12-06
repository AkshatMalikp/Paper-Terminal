// Computes backtests on this machine (where the licensed WRDS data lives) and uploads only the
// results to a database, so the hosted site can show them without the data.
//
//   cd apps/web
//   STRATEGY_PYTHON=python3.12 npx tsx scripts/saved-backtests.ts compute            # all strategies, resumable
//   STRATEGY_PYTHON=python3.12 npx tsx scripts/saved-backtests.ts compute carver_s30 # one strategy
//   DATABASE_URL=postgres://...neon... npx tsx scripts/saved-backtests.ts upload
//
// Results go to strategies/output/saved_backtests.jsonl (gitignored) first. Stored per result:
// statistics, a weekly/monthly equity curve and yearly returns. No prices.
import { createReadStream, existsSync, mkdirSync, readFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import postgres from "postgres";
import { basePayload, savedKey, validateParams, type BacktestParams } from "../src/lib/strategies/backtest-params";
import { runStrategyEngine } from "../src/lib/strategies/python";
import { getContract } from "../src/lib/futures/contracts";
import { STRATEGIES, type StrategyDef } from "../src/lib/strategies/universe";

const OUT_DIR = path.resolve(process.cwd(), "../../strategies/output");
const OUT = path.join(OUT_DIR, "saved_backtests.jsonl");
const CAPITALS = [25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000, 10_000_000];
const RISKS: Record<string, number[]> = { carver_s8: [0.1, 0.2, 0.3], carver_s30: [0.05, 0.1, 0.15], carver_s27: [0.1, 0.2, 0.3] };
const PARALLEL = Number(process.env.PARALLEL ?? 6);
const LIMIT = Number(process.env.LIMIT ?? Infinity); // run only the first N (for a quick check)

/** The contract the builder picks by default for a market at this capital. */
function defaultContract(def: StrategyDef, contracts: string[], capital: number) {
  const micro = contracts.find((s) => getContract(s)?.micro);
  return (def.defaultMicro === "always" || capital < 500_000) && micro ? micro : contracts[0]!;
}

function grid(only?: string): BacktestParams[] {
  const out: BacktestParams[] = [];
  for (const def of STRATEGIES.filter((d) => !only || d.id === only)) {
    const ms = def.markets;
    for (let mask = 1; mask < 1 << ms.length; mask++) {
      const picked = ms.filter((_, i) => mask & (1 << i));
      for (const structure of def.structures?.map((s) => s.id) ?? [undefined]) {
        for (const capital of CAPITALS) {
          for (const riskTarget of RISKS[def.id]!) {
            out.push({ strategy: def.id, capital, riskTarget, structure, symbols: picked.map((m) => defaultContract(def, m.contracts, capital)) });
          }
        }
      }
    }
  }
  return out;
}

type Result = Record<string, unknown> & { equity_curve?: { date: string }[] };

/** Keep at most ~520 points of the equity curve and drop contract identifiers from the data vendor. */
function slim(r: Result): Result {
  const curve = r.equity_curve ?? [];
  const step = Math.ceil(curve.length / 520) || 1;
  const thinned = curve.filter((_, i) => i % step === 0 || i === curve.length - 1);
  const rest: Result = { ...r, equity_curve: thinned };
  delete rest.legs_at_data_end;
  delete rest.positions_at_data_end;
  return round(rest) as Result;
}

/** Four decimals is plenty for display and keeps each saved result small. */
function round(v: unknown): unknown {
  if (typeof v === "number") return Number.isInteger(v) ? v : Math.round(v * 1e4) / 1e4;
  if (Array.isArray(v)) return v.map(round);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)]));
  return v;
}

function done(): Set<string> {
  if (!existsSync(OUT)) return new Set();
  return new Set(readFileSync(OUT, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).key as string));
}

async function compute(only?: string) {
  mkdirSync(OUT_DIR, { recursive: true });
  process.env.CARVER_YAHOO_CACHE ??= path.join(OUT_DIR, "yahoo-cache"); // Strategy 27 fetches the same hourly bars every run
  const have = done();
  const todo = grid(only).filter((p) => {
    const v = validateParams(p);
    return v.ok && !have.has(savedKey(v).key);
  }).slice(0, LIMIT);
  console.log(`${todo.length} backtests to run (${have.size} already saved), ${PARALLEL} at a time`);
  let i = 0;
  let ok = 0;
  let failed = 0;
  const started = Date.now();
  async function worker() {
    while (i < todo.length) {
      const p = todo[i++]!;
      const v = validateParams(p);
      if (!v.ok) continue;
      const k = savedKey(v);
      try {
        const result = await runStrategyEngine<Result>(v.def.commands.backtest, basePayload(v), 300_000);
        appendFileSync(OUT, JSON.stringify({ ...k, strategy: v.def.id, structure: v.structure ?? null, capital: v.capital, risk_target: v.riskTarget, result: slim(result) }) + "\n");
        ok++;
      } catch (e) {
        failed++;
        console.error(`failed ${k.key}: ${(e as Error).message}`);
      }
      const n = ok + failed;
      if (n % 25 === 0) console.log(`${n}/${todo.length} done, ${((Date.now() - started) / 60000).toFixed(1)} min`);
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  console.log(`finished: ${ok} saved, ${failed} failed → ${OUT}`);
}

async function upload() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL to the database to upload to");
  if (!existsSync(OUT)) throw new Error(`Nothing to upload: run "compute" first (${OUT})`);
  const sql = postgres(url, { max: 1 });
  let n = 0;
  const rl = readline.createInterface({ input: createReadStream(OUT) });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    await sql`
      insert into saved_backtests (key, strategy, structure, symbols, markets, capital, risk_target, result, computed_at)
      values (${r.key}, ${r.strategy}, ${r.structure}, ${r.symbols}, ${r.markets}, ${r.capital}, ${r.risk_target}, ${sql.json(r.result)}, now())
      on conflict (key) do update set result = excluded.result, computed_at = now()`;
    if (++n % 200 === 0) console.log(`${n} uploaded`);
  }
  await sql.end();
  console.log(`uploaded ${n} saved backtests`);
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "compute") await compute(arg);
  else if (cmd === "upload") await upload();
  else console.log("usage: saved-backtests.ts compute [strategy] | upload");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
