"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { startNavigationProgress } from "@/lib/navigation-progress";

type Result = { symbol: string; name: string };

export function TickerSearch({ autoFocus = false, size = "lg" }: { autoFocus?: boolean; size?: "sm" | "lg" }) {
  const sm = size === "sm";
  const router = useRouter();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  // Debounced lookup against /api/market/search.
  useEffect(() => {
    const q = query.trim();
    if (!q) return; // the dropdown is hidden while the box is empty
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/market/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
        const body = (await res.json()) as { results: Result[] };
        setResults(body.results);
        setActive(0);
        setOpen(true);
      } catch {
        /* aborted or offline */
      }
    }, 150);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  function go(symbol: string) {
    setOpen(false);
    const destination = `/ticker/${encodeURIComponent(symbol.toUpperCase())}`;
    startNavigationProgress(destination);
    router.push(destination);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = open ? results[active] : undefined;
      if (pick) go(pick.symbol);
      else if (query.trim()) go(query.trim());
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div ref={boxRef} className="relative w-full">
      <div className={`glass flex items-center gap-3 ${sm ? "rounded-xl px-3 py-2" : "rounded-2xl px-5 py-4"}`}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" className="text-white/40" aria-hidden>
          <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
          <path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => results.length && setOpen(true)}
          onKeyDown={onKeyDown}
          autoFocus={autoFocus}
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          placeholder={sm ? "Search ticker or company" : "Search a ticker or company, e.g. AAPL or Tesla"}
          className={`min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-white/35 ${sm ? "text-sm" : "text-base"}`}
        />
        <kbd className={`${sm ? "hidden" : "hidden sm:block"} rounded-md border border-white/15 px-2 py-0.5 font-mono text-xs text-white/40`}>
          Enter
        </kbd>
      </div>
      {open && query.trim() && (
        <ul
          id={listId}
          role="listbox"
          className="glass absolute inset-x-0 z-20 mt-2 overflow-hidden rounded-2xl bg-background/85 p-1.5"
        >
          {results.length === 0 ? (
            <li className="px-4 py-3 text-sm text-white/45">No matching tickers</li>
          ) : (
            results.map((r, i) => (
              <li key={r.symbol} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(r.symbol)}
                  className={`flex w-full items-center gap-4 rounded-xl px-4 py-2.5 text-left ${
                    i === active ? "bg-white/10" : ""
                  }`}
                >
                  <span className="w-16 font-mono font-semibold text-accent">{r.symbol}</span>
                  <span className="truncate text-sm text-white/70">{r.name}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
