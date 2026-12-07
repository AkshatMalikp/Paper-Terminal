import { Suspense } from "react";
import { connection } from "next/server";
import { AppShell } from "@/components/shell/app-shell";
import { ProfileForm } from "@/components/profile/profile-form";
import { requireSession } from "@/lib/session";
import { getUserTheme } from "@/lib/theme-preference";

export const metadata = { title: "Profile · Paper Terminal" };

export default function ProfilePage() {
  return (
    <AppShell>
      <Suspense fallback={<div className="glass h-80 animate-pulse rounded-2xl" />}>
        <ProfileContent />
      </Suspense>
    </AppShell>
  );
}

async function ProfileContent() {
  await connection();
  const { user } = await requireSession();
  const theme = await getUserTheme(user.id);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-white">Your profile</h1>
        <p className="mt-1 text-sm text-white/50">Manage the name and picture shown on your trading desk.</p>
      </div>
      <ProfileForm
        name={user.name}
        email={user.email}
        image={user.image ?? null}
        memberSince={user.createdAt.toISOString()}
        theme={theme}
      />
    </div>
  );
}
