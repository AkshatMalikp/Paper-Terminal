// Shared nav definition + tiny inline icons (no icon library needed).
export const NAV = [
  { href: "/", label: "Markets", icon: "markets", auth: false },
  { href: "/futures", label: "Futures", icon: "futures", auth: false },
  { href: "/strategies", label: "Strategies", icon: "strategies", auth: false },
  { href: "/custom-strategy", label: "Custom Strategy", icon: "custom-strategy", auth: true },
  { href: "/dashboard", label: "Dashboard", icon: "dashboard", auth: true },
  { href: "/portfolio", label: "Portfolio", icon: "portfolio", auth: true },
] as const;

export const QUICK = ["SPY", "QQQ", "AAPL", "NVDA", "TSLA", "MSFT"];

export function Icon({ name, className = "h-4 w-4" }: { name: string; className?: string }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  switch (name) {
    case "markets":
      return (
        <svg viewBox="0 0 24 24" className={className} {...common} aria-hidden>
          <path d="M3 17l5-6 4 3 6-8 3 4" />
          <path d="M3 21h18" />
        </svg>
      );
    case "dashboard":
      return (
        <svg viewBox="0 0 24 24" className={className} {...common} aria-hidden>
          <rect x="3" y="3" width="7" height="9" rx="1.5" />
          <rect x="14" y="3" width="7" height="5" rx="1.5" />
          <rect x="14" y="12" width="7" height="9" rx="1.5" />
          <rect x="3" y="16" width="7" height="5" rx="1.5" />
        </svg>
      );
    case "portfolio":
      return (
        <svg viewBox="0 0 24 24" className={className} {...common} aria-hidden>
          <path d="M12 3a9 9 0 1 0 9 9h-9z" />
          <path d="M15 3.5A9 9 0 0 1 20.5 9H15z" />
        </svg>
      );
    case "futures":
      return (
        <svg viewBox="0 0 24 24" className={className} {...common} aria-hidden>
          <path d="M4 19V9M10 19V5M16 19v-7M22 19H2" />
          <path d="M14 7l3-3 3 3M17 4v6" />
        </svg>
      );
    case "strategies":
      return (
        <svg viewBox="0 0 24 24" className={className} {...common} aria-hidden>
          <path d="M3 12h4l3-7 4 14 3-7h4" />
        </svg>
      );
    case "custom-strategy":
      return (
        <svg viewBox="0 0 24 24" className={className} {...common} aria-hidden>
          <path d="M4 5h16M4 12h9M4 19h16" />
          <circle cx="16" cy="12" r="2" />
          <circle cx="9" cy="5" r="2" />
          <circle cx="14" cy="19" r="2" />
        </svg>
      );
    default:
      return null;
  }
}
