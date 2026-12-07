"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { NAVIGATION_PROGRESS_EVENT } from "@/lib/navigation-progress";

export function NavigationProgress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const route = `${pathname}?${searchParams.toString()}`;
  const [visible, setVisible] = useState(false);
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const routeHideTimer = window.setTimeout(() => setVisible(false), 0);
    const clearTimers = () => {
      if (showTimer.current) clearTimeout(showTimer.current);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      showTimer.current = null;
      hideTimer.current = null;
    };

    const start = () => {
      clearTimers();
      showTimer.current = setTimeout(() => {
        setVisible(true);
        showTimer.current = null;
      }, 120);
      hideTimer.current = setTimeout(() => {
        setVisible(false);
        clearTimers();
      }, 15_000);
    };

    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;

      const destination = new URL(link.href, window.location.href);
      if (destination.origin !== window.location.origin) return;
      if (destination.pathname === window.location.pathname && destination.search === window.location.search) return;
      start();
    };

    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", start);
    window.addEventListener(NAVIGATION_PROGRESS_EVENT, start);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", start);
      window.removeEventListener(NAVIGATION_PROGRESS_EVENT, start);
      clearTimeout(routeHideTimer);
      clearTimers();
    };
  }, [route]);

  if (!visible) return null;

  return (
    <div role="status" aria-label="Loading page" className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-1 overflow-hidden bg-white/10">
      <span className="sr-only">Loading page…</span>
      <div className="navigation-progress-indicator h-full w-1/3 rounded-full bg-accent" />
    </div>
  );
}
