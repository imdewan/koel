import type { Account } from "../../shared/types.ts";
import { session, vault } from "./session.ts";
import { createStore } from "./store.ts";

/** What is on screen. Nothing here is saved except the few things listed in `KEEP`. */

export type View =
  | { kind: "inbox" }
  | { kind: "role"; role: "sent" | "drafts" | "archive" | "trash" | "junk" }
  | { kind: "starred" }
  | { kind: "reminders" }
  | { kind: "scheduled" }
  | { kind: "folder"; acc: string; path: string; name: string }
  | { kind: "search"; text: string };

export type Overlay =
  | null
  | { kind: "palette" }
  | { kind: "remind"; threads: string[] }
  | { kind: "send-later" }
  | { kind: "remind-reply" }
  | { kind: "move"; threads: string[] }
  | { kind: "snippets" }
  | { kind: "shortcuts" }
  | { kind: "add-account"; profileId?: string; accountId?: string }
  | { kind: "profile"; id: string | null }
  | { kind: "split" }
  | { kind: "ask"; start?: string }
  | { kind: "ai-consent"; run: () => void }
  | { kind: "connect"; query: string };

export type Toast = { id: number; text: string; undo?: () => void; until?: number; tone?: "error" };

export type Ui = {
  /** null shows every profile together. */
  profileId: string | null;
  accountId: string | null;
  view: View;
  split: string;
  filter: "all" | "unread" | "starred";
  open: string | null;
  focus: string | null;
  selected: ReadonlySet<string>;
  overlay: Overlay;
  settings: null | "general" | "accounts" | "profiles" | "agents" | "snippets" | "ai" | "security";
  sidebar: boolean;
  online: boolean;
  toasts: Toast[];
  /** Set when a newer version is downloaded and waiting. Calling it switches over. */
  update: (() => void) | null;
  syncing: Record<string, "busy" | string | undefined>;
  firstSync: Record<string, boolean>;
};

export const ui = createStore<Ui>({
  profileId: null,
  accountId: null,
  view: { kind: "inbox" },
  split: "important",
  filter: "all",
  open: null,
  focus: null,
  selected: new Set(),
  overlay: null,
  settings: null,
  sidebar: true,
  online: typeof navigator === "undefined" || navigator.onLine,
  toasts: [],
  update: null,
  syncing: {},
  firstSync: {},
});

const KEEP = "magpie:ui";
/** On a phone the sidebar is a drawer that starts shut. That must not decide how it looks on a wide screen. */
let wideSidebar = true;
export const narrow = (): boolean => matchMedia("(max-width: 760px)").matches;
export const fitSidebar = (): void => ui.set({ sidebar: !narrow() && wideSidebar });
export function restoreUi(): void {
  try {
    const kept = JSON.parse(localStorage.getItem(KEEP) ?? "{}") as Partial<Ui>;
    const profiles = vault().profiles;
    const profileId = profiles.some((p) => p.id === kept.profileId) ? kept.profileId! : profiles.length === 1 ? profiles[0].id : kept.profileId === null ? null : (profiles[0]?.id ?? null);
    ui.set({ profileId, sidebar: !narrow() && (wideSidebar = kept.sidebar ?? true), view: { kind: "inbox" }, split: "important", open: null, focus: null, selected: new Set(), accountId: null, settings: null, overlay: null, filter: "all" });
  } catch {
    ui.set({ profileId: vault().profiles[0]?.id ?? null });
  }
}
ui.subscribe(() => {
  if (!narrow()) wideSidebar = ui.get().sidebar;
  if (session.get().status !== "open" || session.get().demo) return;
  const { profileId } = ui.get();
  try {
    localStorage.setItem(KEEP, JSON.stringify({ profileId, sidebar: wideSidebar }));
  } catch {
    // Private windows can refuse storage. Nothing here is worth stopping for.
  }
});

/** Accounts in the current profile, or the single one picked. */
export function scope(state = ui.get(), v = vault()): Account[] {
  return v.accounts.filter((a) => (!state.profileId || a.profileId === state.profileId) && (!state.accountId || a.id === state.accountId));
}

let toastId = 0;
export function toast(text: string, options: { undo?: () => void; ms?: number; tone?: "error" } = {}): number {
  const id = ++toastId;
  const ms = options.ms ?? (options.tone === "error" ? 8000 : 5000);
  const item: Toast = { id, text, undo: options.undo, tone: options.tone, until: Date.now() + ms };
  // One quiet corner: a new note replaces the last, except a send that is still counting down.
  ui.set((s) => ({ toasts: [...s.toasts.filter((t) => t.tone === "error" || (t.until ?? 0) - Date.now() > 6000).slice(-2), item] }));
  setTimeout(() => dismiss(id), ms);
  return id;
}
export const dismiss = (id: number): void => ui.set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

export const go = (view: View, extra: Partial<Ui> = {}): void =>
  ui.set({ view, open: null, focus: null, selected: new Set(), overlay: null, settings: null, filter: "all", ...(view.kind === "inbox" ? {} : { split: "important" }), ...extra });
