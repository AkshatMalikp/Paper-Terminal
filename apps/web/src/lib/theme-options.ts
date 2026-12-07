export const THEMES = [
  { id: "terminal", name: "Terminal", description: "Navy with warm amber accents.", colors: ["#05070d", "#e6e9ef", "#f0b90b"] },
  { id: "midnight", name: "Midnight", description: "Deep blue with crisp cyan accents.", colors: ["#07111d", "#e3edf7", "#38bdf8"] },
  { id: "forest", name: "Forest", description: "Evergreen with fresh mint accents.", colors: ["#08140f", "#e4efe8", "#34d399"] },
  { id: "paper", name: "Paper", description: "Warm light surfaces with ink text.", colors: ["#f3f0e7", "#202a32", "#925400"] },
  { id: "oled", name: "OLED", description: "True black with violet accents.", colors: ["#000000", "#eeeeF4", "#a78bfa"] },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export function isThemeId(theme: string): theme is ThemeId {
  return THEMES.some((option) => option.id === theme);
}
