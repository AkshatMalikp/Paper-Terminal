import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index";

export function createDb(url = process.env.DATABASE_URL) {
  // postgres.js connects lazily, so a missing URL only fails on the first query
  // (this keeps `next build` working without a database).
  if (!url) console.warn("DATABASE_URL is not set; database queries will fail");
  const client = url ? postgres(url, { prepare: false }) : postgres({ prepare: false });
  return drizzle(client, { schema });
}

export type Db = ReturnType<typeof createDb>;
export { schema };
