import type { Vault } from "../../shared/types.ts";
import { markAllRead, markDone, markRead, moveTo, returnToInbox, sortSender, spam, toggleRead, toggleStar, trash, undoLast, unsubscribe } from "./actions.ts";
import { firstTab, hasTab, tabName, tabsFor } from "./tabs.ts";
import { aiOff, aiShown, summarize, withAi } from "./ai.ts";
import { chat, closeChat, openChat } from "./chat.ts";
import { dissolve } from "./dither.ts";
import { allThreads, index, message, thread, type Thread } from "./mailbox.ts";
import { compose, newMessage, openDraft, outboxCount, reply, saveDrafts, undoSend } from "./outbox.ts";
import { carryPlace } from "./place.ts";
import { lock, session, update, vault } from "./session.ts";
import { setup } from "./setup.ts";
import { filtering, narrowTo } from "./filter.ts";
import { lookAgain, warm } from "./sync.ts";
import { alone, go, homeOf, scope, toast, troubleOf, ui } from "./ui.ts";
import { keepListed, listing } from "./view.ts";

/** Everything Koel can do, in one list. The palette, the keyboard and the buttons all read from here. */

export type Command = {
  id: string;
  title: string | (() => string);
  group: "Conversation" | "Write" | "Go to" | "View" | "Profiles" | "App";
  keys?: string[];
  words?: string;
  when?: () => boolean;
  /** Works while typing in a field too. */
  typing?: boolean;
  /** Holding the key down repeats it. */
  repeat?: boolean;
  hidden?: boolean;
  run: () => void;
};

/** Who runs Koel and how to reach them. */
export const HELP = "https://koel.email/about#help";
/** Checks for new mail because somebody asked, and says how it went. */
export async function lookNow(only?: string[], folders: string[] = []): Promise<void> {
  const bad = await lookAgain(vault().accounts.filter((x) => !only || only.includes(x.id)), folders);
  if (!ui.get().online) return void toast("You are offline. What was loaded before is still here.");
  const [first] = bad;
  if (!first) return void toast("Up to date", { ms: 1800 });
  if (bad.length > 1) return void toast(`${bad.length} accounts could not be checked. They are marked in the sidebar.`, { tone: "error" });
  toast(`${first.email}: ${first.why} ${first.fix ? "Connect it again." : "Koel keeps trying."}`, { tone: "error" });
}
/** What the mark next to an account does when pressed. */
export const mend = (id: string): void => {
  if (troubleOf(ui.get().syncing[id])?.fix) ui.set({ overlay: { kind: "add-account", accountId: id } });
  else void lookNow([id]);
};
export const mac = /Mac|iPhone|iPad/.test(navigator.platform);

/* What the keys act on */

export function targets(): string[] {
  const s = ui.get();
  if (s.selected.size) return [...s.selected];
  const id = s.open ?? s.focus;
  return id && thread(id) ? [id] : [];
}
const current = (): Thread | undefined => {
  const s = ui.get();
  return thread(s.open ?? s.focus ?? "");
};
const has = () => targets().length > 0;
const reading = () => !!ui.get().open;

/** The editor on screen, for overlays and commands that work on it. */
export const editor: { insert: ((html: string) => void) | null; assist: (() => void) | null } = { insert: null, assist: null };

/** The open conversation registers how to move around inside itself. */
export type Reader = { next(): void; prev(): void; toggle(): void; expandAll(): void; scroll(by: number): boolean; focused(): string | undefined };
let reader: Reader | null = null;
export const setReader = (r: Reader | null): void => void (reader = r);

/* Moving through the list */

export function openThread(id: string): void {
  const t = thread(id);
  if (!t) return;
  // A draft on its own opens in the editor, which is the only useful thing to do with it.
  if (t.msgs.every((m) => m.draft)) {
    ui.set({ focus: id });
    void openDraft(t.last);
    return;
  }
  keepListed(id);
  ui.set({ open: id, focus: id, overlay: null });
  if (t.unread) queueMicrotask(() => markRead([id]));
  ahead(id);
}

function ahead(id: string): void {
  const list = listing().threads;
  const i = list.findIndex((t) => t.id === id);
  if (i >= 0) warm(list.slice(i, i + 3).map((t) => t.id));
}

export function moveFocus(delta: number, extend = false): void {
  const s = ui.get();
  const list = listing().threads;
  if (!list.length) return;
  const at = list.findIndex((t) => t.id === (s.open ?? s.focus));
  const next = list[Math.max(0, Math.min(list.length - 1, at < 0 ? 0 : at + delta))];
  if (extend) {
    const selected = new Set(s.selected);
    if (at >= 0) selected.add(list[at].id);
    selected.add(next.id);
    ui.set({ selected, focus: next.id });
  } else if (s.open) {
    if (next.id !== s.open) openThread(next.id);
  } else {
    ui.set({ focus: next.id });
    ahead(next.id);
  }
}

/** Do something to the chosen conversations, then land on the right one. */
export function act(run: (ids: string[]) => void, given?: string[]): void {
  const ids = given ?? targets();
  if (!ids.length) return;
  const before = ui.get();
  const list = listing().threads;
  const at = list.findIndex((t) => t.id === (given && !before.open ? given[0] : (before.open ?? before.focus)));
  const gone = new Set(ids);
  const after = at < 0 ? undefined : (list.slice(at + 1).find((t) => !gone.has(t.id)) ?? list.slice(0, at).findLast((t) => !gone.has(t.id)));
  run(ids);
  // The list settles in a microtask. This one runs right after it, before anything is painted.
  queueMicrotask(() => {
    const now = new Set(listing().threads.map((t) => t.id));
    if (ids.some((id) => now.has(id))) return void (before.selected.size && ui.set({ selected: new Set() }));
    const stay = given && before.focus && !gone.has(before.focus) && !before.open ? before.focus : (after?.id ?? null);
    if (before.open && gone.has(before.open)) {
      if (after && vault().settings.autoAdvance === "next") {
        ui.set({ selected: new Set() });
        openThread(after.id);
      } else ui.set({ open: null, focus: stay, selected: new Set() });
    } else ui.set({ focus: stay, selected: new Set() });
  });
}

const tab = (step: number): void => {
  const s = ui.get();
  if (s.view.kind !== "inbox") return go({ kind: "inbox" });
  const tabs = tabsFor(vault(), s.profileId);
  const i = tabs.findIndex((t) => t.id === s.split);
  ui.set({ split: tabs[(i + step + tabs.length) % tabs.length].id, open: null, focus: null, selected: new Set(), filter: {} });
};

export function switchProfile(id: string | null): void {
  if (ui.get().profileId === id && !ui.get().settings) return;
  dissolve(() => ui.set({ profileId: id, accountId: null, view: { kind: "inbox" }, split: firstTab(id), open: null, focus: null, selected: new Set(), overlay: null, settings: null, filter: {} }));
}
export const sortedProfiles = () => [...vault().profiles].sort((a, b) => a.order - b.order);
export const sortedAccounts = () => [...vault().accounts].sort((a, b) => a.order - b.order);

/** The same move for someone without profiles: one account, or null for all of them. */
export function switchAccount(id: string | null): void {
  const s = ui.get();
  if (s.accountId === id && !s.settings && s.view.kind === "inbox") return;
  const home = homeOf(vault().profiles[0]?.id);
  dissolve(() => ui.set({ profileId: home, accountId: id, view: { kind: "inbox" }, split: firstTab(home), open: null, focus: null, selected: new Set(), overlay: null, settings: null, filter: {} }));
}
/** What the number keys switch between. */
const places = (): { id: string }[] => (alone() ? sortedAccounts() : sortedProfiles());
const cycle = (step: number): void => {
  const ids = [...places().map((p) => p.id), null];
  const s = ui.get();
  const i = ids.indexOf(alone() ? s.accountId : s.profileId);
  (alone() ? switchAccount : switchProfile)(ids[(i + step + ids.length) % ids.length]);
};

/** Delete a profile. Its accounts and tabs are never lost: they move to another one. */
export function deleteProfile(id: string, to: string): void {
  const list = sortedProfiles();
  const gone = list.find((p) => p.id === id);
  const heir = list.find((p) => p.id === to && p.id !== id);
  if (!gone || !heir) return;
  const kept = structuredClone(gone);
  const of = <T extends { id: string; profileId: string | null }>(xs: T[]) => new Set(xs.filter((x) => x.profileId === id).map((x) => x.id));
  const accounts = of(vault().accounts), tabs = of(vault().splits);
  const hand = (v: Vault, to: string) => { for (const x of [...v.accounts, ...v.splits]) if (accounts.has(x.id) || tabs.has(x.id)) Object.assign(x, { profileId: to, t: Date.now() }); };
  update((v) => {
    v.gone[id] = Date.now();
    v.profiles = v.profiles.filter((p) => p.id !== id);
    hand(v, heir.id);
  });
  if (ui.get().profileId === id || alone()) ui.set({ profileId: homeOf(heir.id), accountId: null, open: null, focus: null, selected: new Set() });
  const n = accounts.size;
  const moved = n === 1 ? " Its account" : ` Its ${n} accounts`;
  toast(`${kept.name} is deleted.${n ? `${moved} ${alone() ? (n === 1 ? "is" : "are") + " still here" : `moved to ${heir.name}`}.` : ""}`, { ms: 9000, undo: () => update((v) => {
    delete v.gone[id];
    v.profiles.push({ ...kept, t: Date.now() });
    v.profiles.sort((a, b) => a.order - b.order);
    hand(v, id);
  }) });
}

export function back(): void {
  const s = ui.get();
  if (s.overlay) return ui.set({ overlay: null });
  if (s.settings) return ui.set({ settings: null });
  if (s.selected.size) return ui.set({ selected: new Set() });
  if (s.open) return ui.set({ open: null });
  if (filtering(s.filter)) return ui.set({ filter: {} });
  if (s.view.kind !== "inbox") return go({ kind: "inbox" });
}

const only = (f: "unread" | "starred") => { const now = ui.get().filter; narrowTo(f === "unread" ? { ...now, read: now.read === "unread" ? undefined : "unread" } : { ...now, starred: !now.starred || undefined }); };
/** Answer a conversation, opening it first when it is not on screen. */
export function answer(id: string, mode: "reply" | "replyAll" | "forward", messageId?: string): void {
  if (ui.get().open !== id) openThread(id);
  reply(id, mode, messageId);
}
const write = (mode: "reply" | "replyAll" | "forward") => {
  const t = current();
  if (t) answer(t.id, mode, ui.get().open === t.id ? reader?.focused() : undefined);
};
/** Unread mail in every inbox, whatever is on screen. */
const everyUnread = (): string[] => [...allThreads()].filter((t) => t.unread && t.roles.has("inbox")).map((t) => t.id);
const canWrite = () => vault().accounts.length > 0;
const sender = () => current()?.inbound?.from.email;

/* A newer desktop app */

export function getUpdate(): void {
  window.koel?.version.download();
  toast("The download page is open in your browser. Install the new version over this one.");
}
/** The newer version is here already. Drafts are put away first, and Koel opens again at the same place. */
export async function restart(): Promise<void> {
  await Promise.all([saveDrafts(), carryPlace()]);
  window.koel?.version.restart();
}
/** Asked for while the window is closed. Only when nobody would notice. */
export function restartIfQuiet(): void {
  const { status, demo } = session.get();
  const { toasts, overlay } = ui.get();
  if (demo || !["open", "locked"].includes(status) || compose.get().active || outboxCount() || chat.get().turns.length || toasts.length || overlay) return;
  void restart();
}
export async function lookForUpdate(): Promise<void> {
  try {
    const version = await window.koel!.version.check();
    ui.set({ version });
    toast(version.ready ? `Koel ${version.next} is ready. Restart when it suits you.` : version.next ? `Koel ${version.next} is out. Get it in the sidebar.` : `Koel ${version.current} is the newest version.`);
  } catch {
    toast("Could not look for a new version. Check your connection and try again.", { tone: "error" });
  }
}

const BASE: Command[] = [
  { id: "reply-all", title: "Reply to all", group: "Conversation", keys: ["enter", "a"], when: reading, run: () => write("replyAll") },
  { id: "open", title: "Open", group: "Conversation", keys: ["enter", "o"], hidden: true, when: () => !reading() && !!ui.get().focus, run: () => openThread(ui.get().focus!) },
  { id: "reply", title: "Reply", group: "Conversation", keys: ["r"], when: () => !!current(), run: () => write("reply") },
  { id: "forward", title: "Forward", group: "Conversation", keys: ["f"], when: () => !!current(), run: () => write("forward") },
  { id: "write-ai", title: "Reply with AI", group: "Conversation", keys: ["w"], words: "gemini draft write", when: () => aiShown() && !!current(), run: () => {
    write("replyAll");
    withAi(() => setTimeout(() => editor.assist?.(), 60));
  } },
  { id: "summarize", title: "Sum up", group: "Conversation", keys: ["m"], words: "ai gemini summary summarize short tldr", when: () => aiShown() && !!current(), run: () => {
    const t = current()!;
    withAi(() => {
      if (ui.get().open !== t.id) openThread(t.id);
      void summarize(t);
    });
  } },
  { id: "done", title: "Mark done", group: "Conversation", keys: ["e"], words: "archive finish", when: has, run: () => act(markDone) },
  { id: "not-done", title: "Move to inbox", group: "Conversation", keys: ["shift+e"], words: "unarchive not done", when: has, run: () => act(returnToInbox) },
  { id: "remind", title: "Remind me", group: "Conversation", keys: ["h"], words: "snooze later", when: has, run: () => ui.set({ overlay: { kind: "remind", threads: targets() } }) },
  { id: "star", title: () => (targets().every((id) => thread(id)?.starred) ? "Remove star" : "Star"), group: "Conversation", keys: ["s"], when: has, run: () => act(toggleStar) },
  { id: "read", title: () => (targets().some((id) => thread(id)?.unread) ? "Mark read" : "Mark unread"), group: "Conversation", keys: ["u"], when: has, run: () => {
    const ids = targets();
    const unread = !ids.some((id) => thread(id)?.unread);
    toggleRead(ids);
    if (unread && ui.get().open) ui.set({ open: null });
  } },
  { id: "trash", title: "Move to Trash", group: "Conversation", keys: ["#", "backspace", "delete"], words: "delete remove", when: has, run: () => act(trash) },
  { id: "spam", title: "Report spam", group: "Conversation", keys: ["!"], words: "junk", when: has, run: () => act(spam) },
  { id: "move", title: "Move to folder", group: "Conversation", keys: ["v", "l"], words: "label file", when: has, run: () => ui.set({ overlay: { kind: "move", threads: targets() } }) },
  { id: "tag", title: "Tag", group: "Conversation", keys: ["t"], words: "label category", when: has, run: () => ui.set({ overlay: { kind: "tag", threads: targets() } }) },
  { id: "unsubscribe", title: "Unsubscribe", group: "Conversation", keys: ["mod+u"], when: () => !!current()?.msgs.some((m) => m.unsub), run: () => {
    const t = current();
    if (t) act((ids) => ids.forEach((id) => void unsubscribe(id)), [t.id]);
  } },
  ...(["important", "other", "news", "promo", "money", "social"] as const).map((cat): Command => ({
    id: `sort-${cat}`, title: () => `Always send ${sender() ?? "this sender"} to ${tabName(cat)}`, group: "Conversation", words: "sort sender rule split category", when: () => hasTab(vault(), cat) && !!sender() && current()!.cat !== cat, run: () => act(() => sortSender(sender()!, cat)),
  })),
  { id: "select", title: "Select", group: "View", keys: ["x"], when: () => !!ui.get().focus && !reading(), run: () => toggleSelect(ui.get().focus!) },
  { id: "select-from", title: "Select from here down", group: "View", keys: ["mod+shift+a"], when: () => !reading(), run: () => {
    const list = listing().threads;
    const i = Math.max(0, list.findIndex((t) => t.id === ui.get().focus));
    ui.set({ selected: new Set(list.slice(i).map((t) => t.id)) });
  } },
  { id: "select-all", title: "Select all", group: "View", keys: ["mod+a"], when: () => !reading(), run: () => ui.set({ selected: new Set(listing().threads.map((t) => t.id)) }) },

  { id: "compose", title: "New message", group: "Write", keys: ["c"], words: "compose write email", when: canWrite, run: () => void newMessage() },
  { id: "resume", title: "Go back to your last draft", group: "Write", when: () => Object.keys(compose.get().drafts).length > 0 && !compose.get().active, run: () => {
    const d = Object.values(compose.get().drafts).sort((a, b) => b.t - a.t)[0];
    if (d.threadId) ui.set({ open: d.threadId, focus: d.threadId });
    compose.set({ active: d.id });
  } },
  { id: "undo", title: "Undo", group: "Write", keys: ["z", "mod+z"], run: () => void (undoSend() || undoLast()) },

  { id: "next", title: "Next conversation", group: "View", keys: ["j", "arrowdown"], repeat: true, hidden: true, run: () => moveFocus(1) },
  { id: "prev", title: "Previous conversation", group: "View", keys: ["k", "arrowup"], repeat: true, hidden: true, run: () => moveFocus(-1) },
  { id: "extend-down", title: "Extend selection down", group: "View", keys: ["shift+j", "shift+arrowdown"], repeat: true, hidden: true, when: () => !reading(), run: () => moveFocus(1, true) },
  { id: "extend-up", title: "Extend selection up", group: "View", keys: ["shift+k", "shift+arrowup"], repeat: true, hidden: true, when: () => !reading(), run: () => moveFocus(-1, true) },
  { id: "next-message", title: "Next message", group: "View", keys: ["n"], hidden: true, when: reading, run: () => reader?.next() },
  { id: "prev-message", title: "Previous message", group: "View", keys: ["p"], hidden: true, when: reading, run: () => reader?.prev() },
  { id: "expand", title: "Expand or fold message", group: "View", keys: ["o"], hidden: true, when: reading, run: () => reader?.toggle() },
  { id: "expand-all", title: "Expand all messages", group: "View", keys: ["shift+o"], when: reading, run: () => reader?.expandAll() },
  { id: "scroll", title: "Scroll down", group: "View", keys: [" "], repeat: true, hidden: true, run: () => {
    if (reading()) { if (!reader?.scroll(1)) moveFocus(1); } else moveFocus(10);
  } },
  { id: "scroll-up", title: "Scroll up", group: "View", keys: ["shift+ "], repeat: true, hidden: true, run: () => { if (reading()) reader?.scroll(-1); else moveFocus(-10); } },
  { id: "top", title: "Jump to top", group: "View", keys: ["mod+arrowup", "home"], hidden: true, when: () => !reading(), run: () => moveFocus(-1e9) },
  { id: "bottom", title: "Jump to bottom", group: "View", keys: ["mod+arrowdown", "end"], hidden: true, when: () => !reading(), run: () => moveFocus(1e9) },
  { id: "next-tab", title: "Next tab", group: "View", keys: ["tab"], run: () => tab(1) },
  { id: "prev-tab", title: "Previous tab", group: "View", keys: ["shift+tab"], run: () => tab(-1) },
  { id: "filter", title: "Filter", group: "View", keys: ["shift+f"], words: "filter date sender attachment files account tag narrow advanced", when: () => ui.get().view.kind !== "scheduled" && !reading(), run: () => ui.set({ overlay: { kind: "filter" } }) },
  { id: "filter-unread", title: () => (ui.get().filter.read === "unread" ? "Show read mail too" : "Show unread only"), group: "View", keys: ["shift+u"], run: () => only("unread") },
  { id: "filter-starred", title: () => (ui.get().filter.starred ? "Show mail without a star too" : "Show starred only"), group: "View", keys: ["shift+s"], run: () => only("starred") },
  { id: "sidebar", title: () => (ui.get().sidebar ? "Hide sidebar" : "Show sidebar"), group: "View", keys: ["mod+\\", "["], run: () => ui.set((s) => ({ sidebar: !s.sidebar })) },
  { id: "back", title: "Back", group: "View", keys: ["escape"], hidden: true, run: back },

  { id: "search", title: "Search", group: "Go to", keys: ["/", "mod+f"], typing: false, run: () => {
    const v = ui.get().view;
    if (v.kind !== "search") go({ kind: "search", text: "" });
    setTimeout(() => document.querySelector<HTMLInputElement>(".search input")?.select());
  } },
  { id: "ask", title: "Ask Koel", group: "Go to", keys: ["q"], words: "ai chat assistant question find answer unread summary", when: aiShown, run: () => (ui.get().chat && document.activeElement?.closest(".chat") ? closeChat() : withAi(() => openChat())) },
  { id: "read-everywhere", title: () => (vault().accounts.length > 1 ? "Mark everything read in all accounts" : "Mark everything read"), group: "Conversation", words: "all unread inbox clear", when: () => everyUnread().length > 0, run: () => markAllRead(everyUnread()) },
  { id: "go-inbox", title: "Go to Inbox", group: "Go to", keys: ["g i"], run: () => go({ kind: "inbox" }, { split: firstTab(ui.get().profileId) }) },
  { id: "go-other", title: () => `Go to ${tabName("other")}`, group: "Go to", keys: ["g o"], when: () => hasTab(vault(), "other"), run: () => go({ kind: "inbox" }, { split: "other" }) },
  { id: "go-news", title: () => `Go to ${tabName("news")}`, group: "Go to", keys: ["g n"], when: () => hasTab(vault(), "news"), run: () => go({ kind: "inbox" }, { split: "news" }) },
  { id: "go-promo", title: () => `Go to ${tabName("promo")}`, group: "Go to", keys: ["g p"], words: "offers marketing ads", when: () => hasTab(vault(), "promo"), run: () => go({ kind: "inbox" }, { split: "promo" }) },
  ...([["important", "", "main people"], ["money", "g b", "receipts bills bank orders"], ["social", "g c", "facebook instagram linkedin"], ["all", "g a", "everything"]] as const).map(([id, key, words]): Command => ({
    id: `go-${id}`, title: () => `Go to ${id === "all" && tabName(id) === "All" ? "all mail in the inbox" : tabName(id)}`, group: "Go to", ...(key ? { keys: [key] } : {}), words, when: () => hasTab(vault(), id) && firstTab(ui.get().profileId) !== id, run: () => go({ kind: "inbox" }, { split: id }),
  })),
  { id: "go-starred", title: "Go to Starred", group: "Go to", keys: ["g s"], run: () => go({ kind: "starred" }) },
  { id: "go-reminders", title: "Go to Reminders", group: "Go to", keys: ["g h"], run: () => go({ kind: "reminders" }) },
  { id: "go-scheduled", title: "Go to Scheduled", group: "Go to", keys: ["g l"], run: () => go({ kind: "scheduled" }) },
  { id: "go-drafts", title: "Go to Drafts", group: "Go to", keys: ["g d"], run: () => go({ kind: "role", role: "drafts" }) },
  { id: "go-sent", title: "Go to Sent", group: "Go to", keys: ["g t"], run: () => go({ kind: "role", role: "sent" }) },
  { id: "go-done", title: "Go to Done", group: "Go to", keys: ["g e"], words: "archive", run: () => go({ kind: "role", role: "archive" }) },
  { id: "go-spam", title: "Go to Spam", group: "Go to", keys: ["g !"], run: () => go({ kind: "role", role: "junk" }) },
  { id: "go-trash", title: "Go to Trash", group: "Go to", keys: ["g #"], run: () => go({ kind: "role", role: "trash" }) },

  { id: "next-profile", title: () => (alone() ? "Next account" : "Next profile"), group: "Profiles", keys: ["`"], when: () => places().length > 1, run: () => cycle(1) },
  { id: "all-profiles", title: () => (alone() ? "Show every account together" : "Show every profile together"), group: "Profiles", keys: ["ctrl+0"], typing: true, when: () => places().length > 1, run: () => (alone() ? switchAccount : switchProfile)(null) },
  { id: "new-profile", title: () => (vault().profiles.length < 2 ? "Separate work and private mail" : "New profile"), group: "Profiles", words: "profile split apart", run: () => ui.set({ overlay: vault().profiles.length < 2 ? { kind: "separate" } : { kind: "profile", id: null } }) },
  { id: "add-account", title: "Add an email account", group: "Profiles", words: "connect gmail outlook icloud", run: () => ui.set({ overlay: { kind: "add-account", profileId: ui.get().profileId ?? undefined } }) },
  { id: "new-split", title: "Add a tab", group: "Profiles", words: "split inbox", run: () => ui.set({ overlay: { kind: "split" } }) },

  { id: "palette", title: "Command palette", group: "App", keys: ["mod+k"], typing: true, hidden: true, run: () => ui.set((s) => ({ overlay: s.overlay?.kind === "palette" ? null : { kind: "palette" } })) },
  { id: "shortcuts", title: "Keyboard shortcuts", group: "App", keys: ["?"], words: "help keys", run: () => ui.set({ overlay: { kind: "shortcuts" } }) },
  { id: "help", title: "Help and contact", group: "App", words: "support about question problem bug write email", run: () => void window.open(HELP, "_blank", "noopener") },
  { id: "refresh", title: "Check for new mail", group: "App", keys: ["mod+r"], words: "sync refresh", when: () => !!window.koel || !ui.get().overlay, run: () => void lookNow() },
  { id: "updates", title: "Check for updates", group: "App", words: "new version upgrade", when: () => !!window.koel, run: () => void lookForUpdate() },
  { id: "settings", title: "Settings", group: "App", keys: ["mod+,"], typing: true, run: () => ui.set({ settings: "general", overlay: null }) },
  { id: "automations", title: "Tags and automations", group: "App", words: "rules filters labels ai sort", run: () => ui.set({ settings: "automations", overlay: null }) },
  { id: "agents", title: "Connect an AI agent", group: "App", words: "mcp claude chatgpt cursor", when: () => !aiOff(), run: () => ui.set({ settings: "agents", overlay: null }) },
  { id: "light", title: () => (vault().settings.light ? "Switch to dark mode" : "Switch to light mode"), group: "App", words: "theme look appearance dark light", run: () => dissolve(() => update((v) => { v.settings = { ...v.settings, light: !v.settings.light, t: Date.now() }; })) },
  { id: "lock", title: "Lock Koel", group: "App", keys: ["mod+shift+l"], when: () => !session.get().demo, run: () => dissolve(() => void lock()) },
  { id: "sign-out", title: "Sign out", group: "App", words: "log out logout leave switch login", when: () => !session.get().demo, run: () => ui.set({ overlay: { kind: "sign-out" } }) },
];
// On the web, the browser keeps its own reload key.
if (!window.koel) delete BASE.find((c) => c.id === "refresh")!.keys;

/** What a group is called on screen. */
export const groupName = (g: string): string => (g === "Profiles" && alone() ? "Accounts" : g);

/** The fixed commands plus the ones that depend on this person's profiles and folders. */
export function commands(): Command[] {
  const number = (i: number) => (i < 9 ? [`ctrl+${i + 1}`] : undefined);
  if (alone()) {
    const list = sortedAccounts();
    return [...BASE, ...(list.length > 1 ? list : []).map((a, i): Command => ({ id: `account-${a.id}`, title: `Switch to ${a.email}`, group: "Profiles", keys: number(i), typing: true, words: "account inbox", run: () => switchAccount(a.id) }))];
  }
  const profiles = sortedProfiles().map((p, i): Command => ({
    id: `profile-${p.id}`, title: `Switch to ${p.name}`, group: "Profiles", keys: number(i), typing: true, words: "profile", run: () => switchProfile(p.id),
  }));
  return [...BASE, ...profiles];
}

export function folderCommands(): Command[] {
  const accounts = scope({ ...ui.get(), accountId: null });
  const tags = vault().tags.map((t): Command => ({ id: `tag-${t.id}`, title: `Go to ${t.name}`, group: "Go to", words: "tag label", run: () => go({ kind: "tag", id: t.id }) }));
  return tags.concat(accounts.flatMap((a) => index(a.id).folders.filter((f) => !f.role).map((f): Command => ({
    id: `folder-${a.id}-${f.path}`, title: `Go to ${f.name}`, group: "Go to", words: `folder label ${a.email}`, run: () => go({ kind: "folder", acc: a.id, path: f.path, name: f.name }),
  }))));
}

export const command = (id: string): Command => commands().find((c) => c.id === id)!;
export const runCommand = (id: string): void => {
  const c = commands().find((x) => x.id === id);
  if (c && (!c.when || c.when())) c.run();
};
export const titleOf = (c: Command): string => (typeof c.title === "function" ? c.title() : c.title);

export function toggleSelect(id: string): void {
  const selected = new Set(ui.get().selected);
  if (!selected.delete(id)) selected.add(id);
  ui.set({ selected, focus: id });
}
export function selectTo(id: string): void {
  const s = ui.get();
  const list = listing().threads.map((t) => t.id);
  const a = Math.max(0, list.indexOf(s.focus ?? id));
  const b = list.indexOf(id);
  ui.set({ selected: new Set([...s.selected, ...list.slice(Math.min(a, b), Math.max(a, b) + 1)]), focus: id });
}
export const moveCommand = (ids: string[], path: string, name: string): void => act((x) => moveTo(x, path, name), ids);
export const messageOf = message;

/* Keys */

export function combo(e: KeyboardEvent): string {
  let key = e.key.toLowerCase();
  if (key === "dead" || key === "unidentified") key = e.code === "Backquote" ? "`" : key;
  const mod = mac ? e.metaKey : e.ctrlKey;
  const ctrl = mac ? e.ctrlKey : false;
  // With modifiers held, some layouts report the shifted symbol or a composed character. The key itself is what matters.
  if ((mod || ctrl) && /^(Key|Digit)/.test(e.code)) key = e.code.replace(/^(Key|Digit)/, "").toLowerCase();
  const shift = e.shiftKey && (key.length > 1 || key === " " || /[a-z0-9]/.test(key) || mod);
  return `${mod ? "mod+" : ""}${ctrl ? "ctrl+" : ""}${e.altKey && (mod || key.length > 1) ? "alt+" : ""}${shift ? "shift+" : ""}${key}`;
}

const isField = (el: EventTarget | null): boolean => {
  const x = el as HTMLElement | null;
  return !!x?.closest?.("input, textarea, select, [contenteditable=true], [contenteditable='']");
};

let pending: { key: string; at: number } | null = null;

export function handleKey(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing || session.get().status !== "open") return;
  // The setup has its own practice keys. They must never reach the real mail behind it.
  if (setup.get().active || location.hash.startsWith("#/connect?")) return;
  const typed = combo(e);
  const field = isField(e.target);
  const s = ui.get();
  const list = commands();
  // On Windows and Linux, Ctrl is both the main modifier and the profile key. They never clash: one takes digits only.
  const same = (k: string) => k === typed || (!mac && k.startsWith("ctrl+") && k.replace("ctrl+", "mod+") === typed);
  const allowed = (c: Command) => (!field || c.typing) && (!e.repeat || c.repeat) && (!c.when || c.when());

  if (s.overlay) {
    if (typed === "escape" || typed === "mod+k") {
      e.preventDefault();
      if (typed === "mod+k" && s.overlay.kind !== "palette") ui.set({ overlay: { kind: "palette" } });
      else ui.set({ overlay: null });
    }
    return;
  }
  if (s.chat && typed === "escape" && (e.target as HTMLElement | null)?.closest?.(".chat")) {
    e.preventDefault();
    return closeChat();
  }
  if (s.settings) {
    if (typed === "escape" && !field) {
      e.preventDefault();
      return back();
    }
    if (!/^(mod|ctrl)\+/.test(typed)) return;
  }
  // Space and Enter belong to a focused control, except on list rows, which manage no focus of their own.
  const control = (e.target as HTMLElement | null)?.closest?.("button, a, [role=menuitem], summary");
  if (control && ["enter", " ", "tab", "shift+tab"].includes(typed)) return;
  if (!field && pending && Date.now() - pending.at < 1200) {
    const seq = `${pending.key} ${typed}`;
    pending = null;
    const c = list.find((x) => x.keys?.includes(seq) && allowed(x));
    if (c) {
      e.preventDefault();
      return c.run();
    }
  }
  if (!field && list.some((c) => c.keys?.some((k) => k.startsWith(`${typed} `)))) {
    pending = { key: typed, at: Date.now() };
    return;
  }
  const c = list.find((x) => x.keys?.some(same) && allowed(x));
  if (!c) return;
  e.preventDefault();
  c.run();
}

const NAMES: Record<string, string> = { mod: mac ? "⌘" : "Ctrl", ctrl: mac ? "⌃" : "Ctrl", shift: mac ? "⇧" : "Shift", alt: mac ? "⌥" : "Alt", enter: "↵", escape: "Esc", arrowup: "↑", arrowdown: "↓", backspace: "⌫", delete: "Del", tab: "Tab", " ": "Space" };
/** Split a key into the caps to draw: "mod+shift+a" becomes ⌘ ⇧ A. */
export const caps = (keys: string): string[] =>
  keys.split(/ (?=.)/).flatMap((part) => (part === "" ? ["Space"] : part.split(/\+(?=.)/).map((k) => NAMES[k] ?? k.toUpperCase())));
