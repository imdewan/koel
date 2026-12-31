import { session } from "./session.ts";

/** Koel is dark. Light mode is a choice made in the app, never taken from the system. */
const KEY = "koel:theme";

export const isDark = (): boolean => document.documentElement.dataset.theme !== "light";

export function applyTheme(): void {
  const { status, demo, vault } = session.get();
  // While locked there is no vault to ask, so the look stays as it was.
  if (status === "locked" || status === "loading") return;
  const next = status === "open" && vault.settings.light ? "light" : "dark";
  const root = document.documentElement;
  if (root.dataset.theme !== next) {
    root.dataset.theme = next;
    window.dispatchEvent(new Event("koel:theme"));
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "dark" ? "#0a0a0a" : "#ffffff");
  window.koel?.setTheme(next);
  try {
    if (!demo) localStorage.setItem(KEY, next);
  } catch {
    // Storage can be off. The theme is worked out again on the next visit.
  }
}
