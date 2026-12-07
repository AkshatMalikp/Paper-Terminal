import { schema } from "@paper/db";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { isThemeId, type ThemeId } from "./theme-options";

export async function getUserTheme(userId: string): Promise<ThemeId> {
  const [preference] = await db
    .select({ theme: schema.userPreferences.theme })
    .from(schema.userPreferences)
    .where(eq(schema.userPreferences.userId, userId))
    .limit(1);
  return preference && isThemeId(preference.theme) ? preference.theme : "terminal";
}
