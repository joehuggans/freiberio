/**
 * @file Browser colour preference shared with the startup script in
 * src/app/layout.tsx. Keep the storage key and supported values aligned.
 */

"use client";

import { useLanguage } from "@/components/language-provider";

import { useEffect, useRef, useState } from "react";
import { Moon, Sun } from "lucide-react";

type Theme = "light" | "dark";

const storageKey = "freiberio-theme";

function savedTheme(): Theme | null {
  try {
    const value = localStorage.getItem(storageKey);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Follow the system theme until the user chooses one. Track changes from other tabs
 * and keep an in-memory preference if storage fails.
 */
export function ThemeToggle() {
  const { t } = useLanguage();
  const [theme, setTheme] = useState<Theme | null>(null);
  const preference = useRef<Theme | null>(null);

  useEffect(() => {
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    preference.current = savedTheme();
    const sync = () => {
      const current = preference.current ?? (system.matches ? "dark" : "light");
      document.documentElement.dataset.theme = current;
      setTheme(current);
    };
    const syncStorage = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) {
        preference.current = savedTheme();
        sync();
      }
    };
    sync();
    system.addEventListener("change", sync);
    window.addEventListener("storage", syncStorage);
    return () => {
      system.removeEventListener("change", sync);
      window.removeEventListener("storage", syncStorage);
    };
  }, []);

  function toggle() {
    const current =
      theme ??
      (window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light");
    const next = current === "dark" ? "light" : "dark";
    preference.current = next;
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // The switch still works when browser storage is unavailable.
    }
  }

  const label = theme
    ? theme === "dark"
      ? t("Switch to light theme")
      : t("Switch to dark theme")
    : t("Change color theme");
  return (
    <button
      type="button"
      className="icon-button theme-toggle"
      onClick={toggle}
      aria-label={label}
      title={label}
    >
      <Sun className="theme-sun" size={19} aria-hidden="true" />
      <Moon className="theme-moon" size={19} aria-hidden="true" />
    </button>
  );
}
