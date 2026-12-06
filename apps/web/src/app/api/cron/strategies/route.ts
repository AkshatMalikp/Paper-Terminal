// Scheduled strategy runs. A free scheduler (GitHub Actions, see .github/workflows/strategy-cron.yml)
// calls this with `Authorization: Bearer $CRON_SECRET`. It runs whatever is due for every user with
// a running strategy: daily strategies once per weekday, Strategy 27 at most every 5 minutes in CME
// hours. Safe to call repeatedly: each run is claimed atomically, so nothing trades twice.
import { schema } from "@paper/db";
import { eq } from "drizzle-orm";
import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { runDueStrategies } from "@/lib/strategies/engine";

const { strategyDeployments, paperAccounts } = schema;

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function POST(req: Request) {
  if (!authorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const rows = await db
    .selectDistinct({ userId: paperAccounts.userId })
    .from(strategyDeployments)
    .innerJoin(paperAccounts, eq(paperAccounts.id, strategyDeployments.accountId))
    .where(eq(strategyDeployments.status, "active"));
  const results = [];
  for (const { userId } of rows) {
    try {
      const runs = await runDueStrategies(userId);
      results.push(...runs.map((r) => ({ strategy: r.strategy, ok: !("error" in r), ...("error" in r ? { error: r.error } : { orders: r.orders.length }) })));
    } catch (e) {
      results.push({ strategy: "?", ok: false, error: (e as Error).message });
    }
  }
  return Response.json({ users: rows.length, runs: results });
}
