"use client";

import { useEffect } from "react";
import type { ThemeId } from "@/lib/theme-options";

export function ThemeSync({ theme }: { theme: ThemeId }) {
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return null;
}
