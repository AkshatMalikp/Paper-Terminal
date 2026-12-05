import { createDb, type Db } from "@paper/db";

// Reuse one connection pool across hot reloads in dev.
const globalForDb = globalThis as unknown as { db?: Db };
export const db = globalForDb.db ?? createDb();
if (process.env.NODE_ENV !== "production") globalForDb.db = db;
