// Appearance: Light, Dark or Auto (match the device). Saved per device in localStorage, like the
// design's Settings → Appearance. Auto is the default.
"use client";

import { useEffect, useSyncExternalStore } from "react";

export type ThemeChoice = "light" | "dark" | "auto";
import { THEME_KEY as KEY } from "@/lib/theme-script";
const EVENT = "super-theme";

function stored(): ThemeChoice {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : "auto";
  } catch {
    return "auto";
  }
}

function apply(choice: ThemeChoice) {
  const dark = choice === "dark" || (choice === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

export function setTheme(choice: ThemeChoice) {
  try {
    if (choice === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch { /* storage unavailable: still switch for this visit */ }
  apply(choice);
  window.dispatchEvent(new CustomEvent(EVENT, { detail: choice }));
}

/** The current appearance choice (live) and a setter. */
function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange); // changed in another tab
  return () => { window.removeEventListener(EVENT, onChange); window.removeEventListener("storage", onChange); };
}

export function useTheme(): [ThemeChoice, (choice: ThemeChoice) => void] {
  // "auto" on the server and while hydrating; the saved choice once in the browser.
  const choice = useSyncExternalStore(subscribe, stored, () => "auto" as ThemeChoice);
  return [choice, setTheme];
}

/** Follows the device's light/dark setting while the choice is Auto. */
export function ThemeWatcher() {
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => { if (stored() === "auto") apply("auto"); };
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return null;
}
