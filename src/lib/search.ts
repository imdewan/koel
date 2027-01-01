import { alternatives, parseQuery, type Query } from "../../shared/query.ts";
import { tagsOf } from "./noted.ts";
import { vault } from "./session.ts";
import type { RemoteTerms } from "./api.ts";
import type { Msg, Thread } from "./mailbox.ts";

/** Lowercased text per message, built the first time it is searched and kept with the message. */
const text = new WeakMap<Msg, string>();
export function haystack(m: Msg): string {
  let s = text.get(m);
  if (s === undefined) {
    s = `${m.subject}\n${m.from.name} ${m.from.email}\n${m.to.map((a) => `${a.name} ${a.email}`).join(" ")}\n${m.snippet}`.toLowerCase();
    text.set(m, s);
  }
  return s;
}

const person = (a: { name: string; email: string }) => `${a.name} ${a.email}`.toLowerCase();

/** Left out with a minus: these are about the conversation, the rest is words. */
const WHOLE = /^(from|to|cc|subject|account|tag|label|in|folder|category|is|has|after|since|newer|before|older):/;
function matches(m: Msg, q: Query): boolean {
  for (const w of q.words) if (!haystack(m).includes(w)) return false;
  for (const f of q.from) if (!person(m.from).includes(f)) return false;
  for (const t of q.to) if (![...m.to, ...m.cc].some((a) => person(a).includes(t))) return false;
  for (const s of q.subject) if (!m.subject.toLowerCase().includes(s)) return false;
  if (q.after && m.date < q.after) return false;
  if (q.before && m.date >= q.before) return false;
  if (q.attachment && !m.files) return false;
  return !q.not.some((n) => !WHOLE.test(n) && haystack(m).includes(n));
}

const cache = new Map<string, (t: Thread) => boolean>();

/**
 * Compile a query into a test. Used for the search box and for custom split tabs alike.
 * A search finds a conversation by any of its messages. A list goes by the date it shows, `dateOf`: otherwise "older than a year"
 * would take in a conversation that started long ago and was answered today.
 */
export function compile(text: string, dateOf?: (t: Thread) => number): (t: Thread) => boolean {
  const hit = cache.get(text);
  if (hit) return hit;
  const ways = alternatives(text);
  const tests = ways.map((w) => plain(w, dateOf));
  const test = tests.length === 1 ? tests[0] : (t: Thread) => tests.some((x) => x(t));
  if (cache.size > 40) cache.clear();
  if (!/\b(account|after|since|newer|before|older):/i.test(text)) cache.set(text, test);
  return test;
}

/** One search without OR. */
function plain(text: string, dateOf?: (t: Thread) => number): (t: Thread) => boolean {
  const all = parseQuery(text);
  const q = dateOf ? { ...all, after: undefined, before: undefined } : all;
  const not = q.not.filter((n) => WHOLE.test(n)).map((n) => plain(/\s/.test(n) ? `${n.slice(0, n.indexOf(":") + 1)}"${n.slice(n.indexOf(":") + 1)}"` : n, dateOf));
  const accounts = q.account.length ? new Set(vault().accounts.filter((a) => q.account.some((x) => a.email.toLowerCase().includes(x))).map((a) => a.id)) : null;
  return (t: Thread): boolean => {
    if (accounts && !accounts.has(t.acc)) return false;
    if (dateOf && ((all.after && dateOf(t) < all.after) || (all.before && dateOf(t) >= all.before))) return false;
    if (q.unread !== undefined && t.unread !== q.unread) return false;
    if (q.starred && !t.starred) return false;
    if (q.cat && t.cat !== q.cat && t.kind !== q.cat) return false;
    if (q.tag.length) {
      const on = tagsOf(t).map((x) => x.name.toLowerCase());
      if (!q.tag.every((w) => on.some((n) => n === w || n.replace(/\s+/g, "-") === w))) return false;
    }
    if (q.in && ![...t.roles].some((r) => r.toLowerCase().includes(q.in!) || (q.in === "done" && r === "archive"))) return false;
    return t.msgs.some((m) => matches(m, q)) && !not.some((x) => x(t));
  };
}

/** What a mail server is asked. It gets each side of an OR on its own, and only the first few. */
export const remoteTerms = (text: string): RemoteTerms[] => alternatives(text).slice(0, 4).map(remote);
function remote(text: string): RemoteTerms {
  const q = parseQuery(text);
  return { text: q.words.join(" ") || undefined, from: q.from[0], to: q.to[0], subject: q.subject[0], after: q.after, before: q.before, unread: q.unread, starred: q.starred, attachment: q.attachment };
}
