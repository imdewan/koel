import type { Filter } from "../../shared/query.ts";
import type { Shown } from "./files.ts";
import type { Account, Vault } from "../../shared/types.ts";
import { session, vault } from "./session.ts";
import { createStore } from "./store.ts";
import { firstTab } from "./tabs.ts";

/** What is on screen. Nothing here is saved except the few things listed in `KEEP`. */

export type View =
  | { kind: "inbox" }
  | { kind: "role"; role: "sent" | "drafts" | "archive" | "trash" | "junk" }
  | { kind: "starred" }
  | { kind: "reminders" }
  | { kind: "scheduled" }
  | { kind: "folder"; acc: string; path: string; name: string }
  | { kind: "tag"; id: string }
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
  | { kind: "files"; files: Shown[]; at: number }
  | { kind: "separate" }
  | { kind: "delete-profile"; id: string }
  | { kind: "split"; id?: string; query?: string; name?: string }
  | { kind: "filter" }
  | { kind: "sign-out" }
  | { kind: "tag"; threads: string[] }
  | { kind: "ai-sort"; run: () => void }
  | { kind: "ai-consent"; run: () => void }
  | { kind: "connect"; query: string };

export type Toast = { id: number; text: string; undo?: () => void; until?: number; tone?: "error" };

/** Why an account gets no new mail. `fix` is for what only a person can put right, like a changed password. Anything else Koel keeps trying by itself. */
export type Trouble = { why: string; fix: boolean };
export type Sync = "busy" | Trouble;
export const troubleOf = (s: Sync | undefined): Trouble | null => (typeof s === "object" ? s : null);

export type Ui = {
  /** null shows every profile together. */
  profileId: string | null;
  accountId: string | null;
  view: View;
  split: string;
  /** What the list is narrowed down to. Empty for all of it. */
  filter: Filter;
  open: string | null;
  focus: string | null;
  selected: ReadonlySet<string>;
  overlay: Overlay;
  settings: null | "general" | "accounts" | "profiles" | "agents" | "snippets" | "automations" | "ai" | "security";
  sidebar: boolean;
  /** The assistant, next to the mail. */
  chat: boolean;
  /** It takes the place of the mail instead of standing next to it. */
  chatWide: boolean;
  online: boolean;
  toasts: Toast[];
  /** Set when a newer version is downloaded and waiting. Calling it switches over. */
  update: (() => void) | null;
  /** Which desktop app this is, and the newer one once there is one. */
  version: KoelVersion | null;
  syncing: Record<string, Sync | undefined>;
  firstSync: Record<string, boolean>;
};

export const ui = createStore<Ui>({
  profileId: null,
  accountId: null,
  view: { kind: "inbox" },
  split: "important",
  filter: {},
  open: null,
  focus: null,
  selected: new Set(),
  overlay: null,
  settings: null,
  sidebar: true,
  chat: false,
  chatWide: false,
  online: typeof navigator === "undefined" || navigator.onLine,
  toasts: [],
  update: null,
  version: null,
  syncing: {},
  firstSync: {},
});

/**
 * With a single profile there is nothing to keep apart. Koel then goes by account: profiles are not
 * mentioned anywhere, and the accounts take their place in the sidebar, the menus and on the keys.
 */
export const alone = (v = vault()): boolean => v.profiles.length < 2 || !!v.settings.byAccount;
/** The profile to be in for something that belongs to `id`. Nobody is in one while accounts stand in for them. */
export const homeOf = (id: string | null | undefined, v = vault()): string | null => (v.profiles.length < 2 ? (v.profiles[0]?.id ?? null) : v.settings.byAccount ? null : (id ?? null));

/** The name behind an address: of its own account, or else of the first account that has one. */
export const nameFrom = (accounts: Account[], email: string): string => {
  const names = [...accounts].sort((a, b) => Number(b.email.toLowerCase() === email.toLowerCase()) - Number(a.email.toLowerCase() === email.toLowerCase()) || a.order - b.order).map((a) => a.name.trim());
  return names.find((n) => n && !n.includes("@")) ?? email.split("@")[0];
};
/** What to call the person who is signed in. */
export const myName = (v: Vault, email: string): string => v.settings.name?.trim() || nameFrom(v.accounts, email);

const KEEP = "koel:ui";
/** On a phone the sidebar is a drawer that starts shut. That must not decide how it looks on a wide screen. */
let wideSidebar = true;
export const narrow = (): boolean => matchMedia("(max-width: 760px)").matches;
export const fitSidebar = (): void => ui.set({ sidebar: !narrow() && wideSidebar });
export function restoreUi(): void {
  try {
    const kept = JSON.parse(localStorage.getItem(KEEP) ?? "{}") as Partial<Ui>;
    const profiles = vault().profiles;
    const profileId = homeOf(profiles.some((p) => p.id === kept.profileId) ? kept.profileId! : kept.profileId === null ? null : (profiles[0]?.id ?? null));
    ui.set({ profileId, sidebar: !narrow() && (wideSidebar = kept.sidebar ?? true), view: { kind: "inbox" }, split: firstTab(profileId), open: null, focus: null, selected: new Set(), accountId: alone() && vault().accounts.some((a) => a.id === kept.accountId) ? kept.accountId! : null, settings: null, overlay: null, filter: {} });
  } catch {
    ui.set({ profileId: homeOf(vault().profiles[0]?.id) });
  }
}
ui.subscribe(() => {
  if (!narrow()) wideSidebar = ui.get().sidebar;
  if (session.get().status !== "open" || session.get().demo) return;
  const { profileId, accountId } = ui.get();
  try {
    localStorage.setItem(KEEP, JSON.stringify({ profileId, accountId, sidebar: wideSidebar }));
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
  ui.set({ view, open: null, focus: null, selected: new Set(), overlay: null, settings: null, filter: {}, ...(view.kind === "inbox" && ui.get().view.kind === "inbox" ? {} : { split: firstTab(ui.get().profileId) }), ...extra });
