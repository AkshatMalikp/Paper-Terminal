"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { signOut, useSession } from "@/lib/auth-client";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { Icon, NAV, QUICK } from "./nav-items";

function initials(name: string) {
  return name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?";
}

/** Desktop: fixed left rail. Mobile: compact top bar with the same links. */
export function Sidebar({ status }: { status: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session, isPending } = useSession();
  const [signingOut, setSigningOut] = useState(false);

  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  const items = NAV.filter((n) => !n.auth || session);

  async function onSignOut() {
    setSigningOut(true);
    await signOut();
    startNavigationProgress("/");
    router.replace("/");
    router.refresh();
    setSigningOut(false);
  }

  return (
    <>
      {/* desktop rail */}
      <aside className="glass fixed inset-y-0 left-0 z-30 hidden w-[220px] flex-col rounded-none border-y-0 border-l-0 lg:flex">
        <Link href="/" className="flex items-center gap-2.5 px-5 pb-5 pt-5">
          <span className="glass flex h-8 w-8 items-center justify-center rounded-lg font-mono font-bold text-accent">P</span>
          <span className="whitespace-nowrap font-mono text-[12px] font-semibold tracking-[0.14em] text-white/90">PAPER TERMINAL</span>
        </Link>

        <nav className="space-y-0.5 px-3">
          {items.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition ${
                isActive(n.href) ? "bg-white/10 text-white shadow-inner" : "text-white/55 hover:bg-white/5 hover:text-white"
              }`}
            >
              <Icon name={n.icon} />
              {n.label}
            </Link>
          ))}
        </nav>

        <div className="mt-6 px-5 text-[10px] uppercase tracking-[0.2em] text-white/30">Quick tickers</div>
        <div className="mt-2 grid grid-cols-3 gap-1.5 px-3">
          {QUICK.map((s) => (
            <Link
              key={s}
              href={`/ticker/${s}`}
              className={`rounded-lg px-2 py-1.5 text-center font-mono text-xs transition ${
                pathname === `/ticker/${s}` ? "bg-amber-400/15 text-accent" : "bg-white/[0.04] text-white/60 hover:bg-white/10 hover:text-white"
              }`}
            >
              {s}
            </Link>
          ))}
        </div>

        <div className="mt-auto space-y-3 p-3">
          <div className="rounded-xl bg-white/[0.04] px-3 py-2 text-xs">{status}</div>
          {isPending ? (
            <div className="h-14 animate-pulse rounded-xl bg-white/5" />
          ) : session ? (
            <div className="flex items-center gap-3 rounded-xl bg-white/[0.04] p-2.5">
              <Link href="/profile" aria-label="Open your profile" className="glass flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-semibold text-white/90">
                {session.user.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={session.user.image} alt="" className="h-full w-full object-cover" />
                ) : initials(session.user.name)}
              </Link>
              <div className="min-w-0 flex-1">
                <Link href="/profile" className="block truncate text-sm text-white hover:text-accent">{session.user.name}</Link>
                <button onClick={onSignOut} disabled={signingOut} className="text-xs text-white/45 hover:text-white">
                  {signingOut ? "Signing out…" : "Sign out"}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid gap-2">
              <Link
                href="/sign-up"
                className="rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 py-2 text-center text-sm font-semibold text-black hover:brightness-110"
              >
                Get started
              </Link>
              <Link href="/sign-in" className="rounded-xl py-2 text-center text-sm text-white/70 hover:bg-white/10 hover:text-white">
                Sign in
              </Link>
            </div>
          )}
        </div>
      </aside>

      {/* mobile / tablet bar */}
      <header className="glass sticky top-0 z-30 flex items-center gap-2 rounded-none border-x-0 border-t-0 px-3 py-2 lg:hidden">
        <Link href="/" className="glass mr-1 flex h-8 w-8 items-center justify-center rounded-lg font-mono font-bold text-accent">
          P
        </Link>
        <nav className="flex flex-1 gap-1 overflow-x-auto">
          {items.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-label={n.label}
              className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs ${
                isActive(n.href) ? "bg-white/10 text-white" : "text-white/55"
              }`}
            >
              <Icon name={n.icon} className="h-3.5 w-3.5" />
              <span className="hidden min-[400px]:inline">{n.label}</span>
            </Link>
          ))}
        </nav>
        {!isPending &&
          (session ? (
            <div className="flex shrink-0 items-center gap-2">
              <Link href="/profile" aria-label="Open your profile" className="glass flex h-8 w-8 items-center justify-center overflow-hidden rounded-full text-[10px] font-semibold text-white/90">
                {session.user.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={session.user.image} alt="" className="h-full w-full object-cover" />
                ) : initials(session.user.name)}
              </Link>
              <button onClick={onSignOut} className="text-xs text-white/50">
                Sign out
              </button>
            </div>
          ) : (
            <Link href="/sign-in" className="shrink-0 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-semibold text-black">
              Sign in
            </Link>
          ))}
      </header>
    </>
  );
}
