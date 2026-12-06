// Runs the Python strategy engine (../../strategies, module `carver`) as a child process.
// All strategy maths stays in Python; this file only passes JSON in and out.
import { spawn } from "node:child_process";
import path from "node:path";

const PYTHON = process.env.STRATEGY_PYTHON || "python3";
// `next dev` runs from apps/web, so the repo's strategies folder is two levels up.
const STRATEGIES_DIR = process.env.STRATEGIES_DIR || path.resolve(process.cwd(), "../../strategies");

export class StrategyEngineError extends Error {}

export function runStrategyEngine<T>(command: string, payload: unknown, timeoutMs = 120_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const child = spawn(/*turbopackIgnore: true*/ PYTHON, ["-m", "carver", "api", command], { cwd: STRATEGIES_DIR, env: process.env });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new StrategyEngineError(`Strategy engine timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new StrategyEngineError(`Could not start ${PYTHON} (set STRATEGY_PYTHON): ${e.message}`));
    });
    child.on("close", () => {
      clearTimeout(timer);
      let parsed: (T & { error?: string }) | null = null;
      try {
        parsed = JSON.parse(out);
      } catch {
        reject(new StrategyEngineError(`Strategy engine returned no JSON. ${err.trim().split("\n").slice(-3).join(" ")}`));
        return;
      }
      if (parsed && typeof parsed === "object" && "error" in parsed && parsed.error) {
        reject(new StrategyEngineError(String(parsed.error)));
        return;
      }
      resolve(parsed as T);
    });
    child.stdin.end(JSON.stringify(payload));
  });
}
