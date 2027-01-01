import { noteId, trimNoted } from "../../shared/automations.ts";
import type { Category, Id, Noted, Tag } from "../../shared/types.ts";
import { allThreads, mailbox, type Msg, type Thread, wroteIt } from "./mailbox.ts";
import { update, vault } from "./session.ts";

/** Tags and tabs that were put on single messages, looked up fast. They live in the vault, so every device agrees. */

let from: Noted[] | null = null;
let by = new Map<string, Noted>();
const names = new WeakMap<Msg, string>();
const nameOf = (m: Msg): string => {
  let n = names.get(m);
  if (!n) names.set(m, (n = noteId(m.acc, m.mid)));
  return n;
};
export function noted(m: Msg): Noted | undefined {
  const list = vault().noted;
  if (list !== from) {
    from = list;
    by = new Map(list.map((n) => [n.id, n]));
  }
  return by.size ? by.get(nameOf(m)) : undefined;
}

export type Jot = { m: Msg; add?: Id[]; drop?: Id[]; tab?: Category; ran?: Id; seen?: boolean; drafts?: string };
/** Write down what was decided about some messages, in one go. */
export function jot(list: Jot[]): void {
  if (!list.length) return;
  update((v) => {
    const at = new Map(v.noted.map((n) => [n.id, n]));
    const now = Date.now();
    for (const j of list) {
      const id = nameOf(j.m);
      const n: Noted = at.get(id) ?? { id, t: now };
      const g = new Set(n.g ?? []);
      for (const x of j.drop ?? []) g.delete(x);
      for (const x of j.add ?? []) g.add(x);
      if (g.size) n.g = [...g];
      else delete n.g;
      if (j.tab) n.c = j.tab;
      if (j.ran && !n.r?.includes(j.ran)) n.r = [...(n.r ?? []), j.ran];
      if (j.seen) n.s = 1;
      if (j.drafts) n.d = j.drafts;
      n.t = now;
      at.set(id, n);
    }
    v.noted = trimNoted([...at.values()]);
  });
}

/** The tags on a conversation, in the order the person keeps them. */
export function tagsOf(t: Thread): Tag[] {
  const { tags, noted: notes } = vault();
  if (!tags.length || !notes.length) return [];
  const on = new Set<string>();
  const open = new Set<string>();
  for (const m of t.msgs) for (const g of noted(m)?.g ?? []) {
    on.add(g);
    if (!t.msgs.some((x) => x.date > m.date && !x.draft && wroteIt(x))) open.add(g);
  }
  return on.size ? tags.filter((x) => (x.reply ? open : on).has(x.id)) : [];
}

let memo: { version: number; notes: Noted[]; unread: Record<string, number>; all: Record<string, number> } | null = null;
/** How many conversations wear each tag, and how many of those are unread in the inbox. */
export function tagCounts(): { unread: Record<string, number>; all: Record<string, number> } {
  const { version } = mailbox.get();
  const notes = vault().noted;
  if (memo?.version === version && memo.notes === notes) return memo;
  memo = { version, notes, unread: {}, all: {} };
  if (notes.length) for (const t of allThreads()) {
    if (t.roles.has("trash") || t.roles.has("junk")) continue;
    for (const { id } of tagsOf(t)) {
      memo.all[id] = (memo.all[id] ?? 0) + 1;
      if (t.unread && t.roles.has("inbox")) memo.unread[id] = (memo.unread[id] ?? 0) + 1;
    }
  }
  return memo;
}
/** How often each automation has run, as far as the notes go back. */
export function runCounts(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const n of vault().noted) for (const r of n.r ?? []) out[r] = (out[r] ?? 0) + 1;
  return out;
}
