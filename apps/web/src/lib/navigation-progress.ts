export const NAVIGATION_PROGRESS_EVENT = "paper-terminal:navigation-start";

export function startNavigationProgress(destination: string) {
  if (typeof window === "undefined") return;
  const url = new URL(destination, window.location.href);
  if (url.origin !== window.location.origin) return;
  if (url.pathname === window.location.pathname && url.search === window.location.search) return;
  window.dispatchEvent(new Event(NAVIGATION_PROGRESS_EVENT));
}
