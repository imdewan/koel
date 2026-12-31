import type { Theme } from "../../shared/types.ts";
import { session } from "./session.ts";
import { ui } from "./ui.ts";

/** Each profile can have its own look, so a glance at the window says which life this is. */
const dark = matchMedia("(prefers-color-scheme: dark)");

export const isDark = (): boolean => document.documentElement.dataset.theme === "dark";

export function currentTheme(): Theme {
  const { vault, status } = session.get();
  if (status !== "open") return "system";
  return vault.profiles.find((p) => p.id === ui.get().profileId)?.theme ?? "system";
}

export function applyTheme(theme: Theme = currentTheme()): void {
  const next = theme === "dark" || (theme === "system" && dark.matches) ? "dark" : "light";
  const root = document.documentElement;
  if (root.dataset.theme !== next) {
    root.dataset.theme = next;
    window.dispatchEvent(new Event("magpie:theme"));
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "dark" ? "#0a0a0a" : "#ffffff");
  window.magpie?.setTheme(theme);
  try {
    if (!session.get().demo) localStorage.setItem("magpie:theme", theme);
  } catch {
    // Storage can be off. The theme is worked out again on the next visit.
  }
}
dark.addEventListener("change", () => applyTheme());
