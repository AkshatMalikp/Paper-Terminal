"use server";

import { schema } from "@paper/db";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { isThemeId } from "@/lib/theme-options";

export async function saveThemeAction(theme: string): Promise<{ ok: boolean; message: string }> {
  if (!isThemeId(theme)) return { ok: false, message: "Choose one of the available themes." };
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return { ok: false, message: "Sign in to save your theme." };
  await db
    .insert(schema.userPreferences)
    .values({ userId: session.user.id, theme, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: schema.userPreferences.userId,
      set: { theme, updatedAt: new Date() },
    });
  return { ok: true, message: "Theme saved to your profile." };
}
