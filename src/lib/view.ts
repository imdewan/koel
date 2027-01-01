import type { Split, Vault } from "../../shared/types.ts";
import { allThreads, mailbox, type Thread } from "./mailbox.ts";
import { tagsOf } from "./noted.ts";
import { compile } from "./search.ts";
import { session, vault } from "./session.ts";
import { scope, type Ui, ui, type View } from "./ui.ts";

export type Tab = { id: string; name: string };
const BUILT_IN: Tab[] = [{ id: "important", name: "Important" }, { id: "other", name: "Other" }, { id: "news", name: "News" }, { id: "promo", name: "Promotions" }];
/** The tabs everybody has. Promotions can be turned off, and then that mail stays in News and Other. */
export const builtIn = (v: Vault): Tab[] => (v.settings.promos === false ? BUILT_IN.slice(0, 3) : BUILT_IN);

export function splitsFor(v: Vault, profileId: string | null): Split[] {
  return v.splits.filter((s) => !s.profileId || !profileId || s.profileId === profileId);
}

export const tabsFor = (v: Vault, profileId: string | null): Tab[] => [BUILT_IN[0], ...splitsFor(v, profileId), ...builtIn(v).slice(1)];

/** Which tab an inbox conversation belongs to. The person's own splits win over the automatic ones. */
function tabOf(t: Thread, splits: Split[]): string {
  for (const s of splits) if (compile(s.query)(t)) return s.id;
  return t.cat;
}

export type Listing = { threads: Thread[]; counts: Record<string, number>; totals: Record<string, number> };

/** Conversations opened while a filter is on stay in the list, so reading one does not make it vanish. */
let sticky = { key: "", ids: new Set<string>() };
const stickyKey = (s: Ui) => JSON.stringify([s.profileId, s.accountId, s.view, s.split, s.filter]);
export function keepListed(id: string): void {
  const s = ui.get();
  if (s.filter === "all") return;
  if (sticky.key !== stickyKey(s)) sticky = { key: stickyKey(s), ids: new Set() };
  sticky.ids.add(id);
}

let memo: { key: string; vault: Vault; value: Listing } | null = null;

const sortKey = (t: Thread, view: View): number => {
  if (view.kind === "inbox") return t.inbound?.date ?? t.date;
  if (view.kind === "role" && view.role === "sent") {
    for (let i = t.msgs.length - 1; i >= 0; i--) if (t.msgs[i] !== t.inbound && !t.msgs[i].draft) return t.msgs[i].date;
  }
  return t.date;
};

/** The conversations on screen, newest first. Recomputed only when mail, the vault or the view changes. */
export function listing(state: Ui = ui.get()): Listing {
  const v = vault();
  const key = JSON.stringify([mailbox.get().version, state.profileId, state.accountId, state.view, state.split, state.filter]);
  if (memo && memo.key === key && memo.vault === v) return memo.value;
  const accs = new Set(scope(state, v).map((a) => a.id));
  const splits = splitsFor(v, state.profileId);
  const waiting = new Map(v.reminders.map((r) => [`${r.accountId}|${r.mid}`, r]));
  const { view } = state;
  const kept = sticky.key === stickyKey(state) ? sticky.ids : null;
  const counts: Record<string, number> = {};
  const totals: Record<string, number> = {};
  const out: Thread[] = [];
  const test = view.kind === "search" ? compile(view.text) : null;

  for (const t of allThreads()) {
    if (!accs.has(t.acc)) continue;
    const inbox = t.roles.has("inbox");
    let tab = "";
    if (inbox) {
      tab = tabOf(t, splits);
      totals[tab] = (totals[tab] ?? 0) + 1;
      if (t.unread) counts[tab] = (counts[tab] ?? 0) + 1;
    }
    let show = false;
    switch (view.kind) {
      case "inbox": show = inbox && tab === state.split; break;
      case "starred": show = t.starred && !t.roles.has("trash"); break;
      case "reminders": show = waiting.size > 0 && t.msgs.some((m) => waiting.has(m.id)); break;
      case "scheduled": break;
      case "role":
        show = view.role === "archive" ? !inbox && (t.roles.has("archive") || t.roles.has("all")) && !t.roles.has("trash") && !t.roles.has("junk") && t.msgs.some((m) => !m.draft)
          : view.role === "drafts" ? t.msgs.some((m) => m.draft && !t.roles.has("trash")) : t.roles.has(view.role);
        break;
      case "folder": show = t.acc === view.acc && t.msgs.some((m) => m.at[view.path] !== undefined); break;
      case "tag": show = !t.roles.has("trash") && !t.roles.has("junk") && tagsOf(t).some((x) => x.id === view.id); break;
      case "search": show = test!(t); break;
    }
    if (show && (state.filter === "all" || (state.filter === "unread" ? t.unread : t.starred) || kept?.has(t.id))) out.push(t);
  }
  if (view.kind === "reminders") {
    const due = (t: Thread) => Math.min(...t.msgs.map((m) => waiting.get(m.id)?.until ?? Infinity));
    out.sort((a, b) => due(a) - due(b));
  } else out.sort((a, b) => sortKey(b, view) - sortKey(a, view));
  const value = { threads: out, counts, totals };
  memo = { key, vault: v, value };
  return value;
}

/** Unread mail in the inbox per account: what is important, or all of it, like the number next to Inbox. */
export function unreadByAccount(all = false): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of allThreads()) if (t.unread && (all || t.cat === "important") && t.roles.has("inbox")) out[t.acc] = (out[t.acc] ?? 0) + 1;
  return out;
}
/** The same per profile, for the switcher and the app badge. */
export function unreadByProfile(): Record<string, number> {
  const n = unreadByAccount();
  const out: Record<string, number> = {};
  for (const a of session.get().vault.accounts) if (n[a.id]) out[a.profileId] = (out[a.profileId] ?? 0) + n[a.id];
  return out;
}

export const viewTitle = (view: View): string => {
  switch (view.kind) {
    case "inbox": return "Inbox";
    case "starred": return "Starred";
    case "reminders": return "Reminders";
    case "scheduled": return "Scheduled";
    case "role": return { sent: "Sent", drafts: "Drafts", archive: "Done", trash: "Trash", junk: "Spam" }[view.role];
    case "folder": return view.name;
    case "tag": return vault().tags.find((t) => t.id === view.id)?.name ?? "Tag";
    case "search": return "Search";
  }
};
