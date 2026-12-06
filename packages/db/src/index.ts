import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index";

export function createDb(url = process.env.DATABASE_URL) {
  // postgres.js connects lazily, so a missing URL only fails on the first query
  // (this keeps `next build` working without a database).
  if (!url) console.warn("DATABASE_URL is not set; database queries will fail");
  // Timestamps are stored without a zone, so pin the session to UTC; otherwise defaultNow()
  // would write the machine's local time and every order time would be off by the UTC offset.
  const options = { prepare: false, connection: { TimeZone: "UTC" } };
  const client = url ? postgres(url, options) : postgres(options);
  return drizzle(client, { schema });
}

export type Db = ReturnType<typeof createDb>;
export { schema };
