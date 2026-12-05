import { schema } from "@paper/db";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "./auth";
import { db } from "./db";

/** Validates the session against the database. Call inside a <Suspense> boundary. */
export async function getSession() {
  return auth.api.getSession({ headers: await headers() });
}

/** Returns the session or sends the visitor to /sign-in. */
export async function requireSession() {
  const session = await getSession();
  if (!session) redirect("/sign-in");
  return session;
}

export async function getPaperAccount(userId: string) {
  const [account] = await db
    .select()
    .from(schema.paperAccounts)
    .where(eq(schema.paperAccounts.userId, userId))
    .limit(1);
  return account ?? null;
}
