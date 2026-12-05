"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { signOut } from "@/lib/auth-client";

export function UserMenu({ name, email }: { name: string; email: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  async function onSignOut() {
    setPending(true);
    await signOut();
    router.replace("/");
    router.refresh();
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="glass flex h-9 w-9 items-center justify-center rounded-full text-xs font-semibold text-white/90 hover:bg-white/10"
      >
        {initials || "?"}
      </button>
      {open && (
        <div role="menu" className="glass absolute right-0 z-20 mt-2 w-64 rounded-2xl bg-[#0b1020]/85 p-2">
          <div className="px-3 py-2">
            <div className="truncate text-sm font-medium text-white">{name}</div>
            <div className="truncate text-xs text-white/50">{email}</div>
          </div>
          <div className="my-1 h-px bg-white/10" />
          <a href="/dashboard" role="menuitem" className="block rounded-xl px-3 py-2 text-sm text-white/80 hover:bg-white/10">
            Dashboard
          </a>
          <button
            type="button"
            role="menuitem"
            onClick={onSignOut}
            disabled={pending}
            className="w-full rounded-xl px-3 py-2 text-left text-sm text-white/80 hover:bg-white/10 disabled:opacity-50"
          >
            {pending ? "Signing out…" : "Sign out"}
          </button>
        </div>
      )}
    </div>
  );
}
