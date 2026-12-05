"use client";

import Link from "next/link";
import { UserMenu } from "@/components/auth/user-menu";
import { useSession } from "@/lib/auth-client";

/** Public top bar: logo on the left, sign-in (or dashboard + account menu) on the right. */
export function SiteHeader() {
  const { data: session, isPending } = useSession();

  return (
    <header className="glass sticky top-3 z-30 mx-auto flex w-full max-w-6xl items-center justify-between rounded-2xl px-4 py-2.5">
      <Link href="/" className="flex items-center gap-3">
        <span className="glass flex h-8 w-8 items-center justify-center rounded-lg font-mono font-bold text-accent">P</span>
        <span className="font-mono text-sm font-semibold tracking-[0.2em] text-white/90">PAPER TERMINAL</span>
      </Link>
      <nav className="flex items-center gap-2 text-sm">
        {isPending ? (
          <span className="h-9 w-40 animate-pulse rounded-xl bg-white/5" />
        ) : session ? (
          <>
            <Link
              href="/dashboard"
              className="rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 px-4 py-2 font-semibold text-black hover:brightness-110"
            >
              Dashboard
            </Link>
            <UserMenu name={session.user.name} email={session.user.email} />
          </>
        ) : (
          <>
            <Link href="/sign-in" className="rounded-xl px-4 py-2 text-white/80 hover:bg-white/10 hover:text-white">
              Sign in
            </Link>
            <Link
              href="/sign-up"
              className="rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 px-4 py-2 font-semibold text-black hover:brightness-110"
            >
              Get started
            </Link>
          </>
        )}
      </nav>
    </header>
  );
}
