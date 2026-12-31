import { parseQuery, type Query } from "../../shared/query.ts";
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

function matches(m: Msg, q: Query): boolean {
  for (const w of q.words) if (!haystack(m).includes(w)) return false;
  for (const f of q.from) if (!person(m.from).includes(f)) return false;
  for (const t of q.to) if (![...m.to, ...m.cc].some((a) => person(a).includes(t))) return false;
  for (const s of q.subject) if (!m.subject.toLowerCase().includes(s)) return false;
  if (q.after && m.date < q.after) return false;
  if (q.before && m.date >= q.before) return false;
  if (q.attachment && !m.files) return false;
  for (const n of q.not) {
    const [key, value] = n.includes(":") ? [n.slice(0, n.indexOf(":")), n.slice(n.indexOf(":") + 1)] : ["", n];
    if (key === "from" ? person(m.from).includes(value) : key === "subject" ? m.subject.toLowerCase().includes(value) : key === "is" ? (value === "unread" ? !m.seen : value === "starred" && m.starred) : haystack(m).includes(value)) return false;
  }
  return true;
}

const cache = new Map<string, (t: Thread) => boolean>();

/** Compile a query into a test. Used for the search box and for custom split tabs alike. */
export function compile(text: string): (t: Thread) => boolean {
  const hit = cache.get(text);
  if (hit) return hit;
  const q = parseQuery(text);
  const accounts = q.account.length ? new Set(vault().accounts.filter((a) => q.account.some((x) => a.email.toLowerCase().includes(x))).map((a) => a.id)) : null;
  const test = (t: Thread): boolean => {
    if (accounts && !accounts.has(t.acc)) return false;
    if (q.unread !== undefined && t.unread !== q.unread) return false;
    if (q.starred && !t.starred) return false;
    if (q.cat && t.cat !== q.cat) return false;
    if (q.in && ![...t.roles].some((r) => r.toLowerCase().includes(q.in!) || (q.in === "done" && r === "archive"))) return false;
    return t.msgs.some((m) => matches(m, q));
  };
  if (cache.size > 40) cache.clear();
  if (!accounts && !q.after && !q.before) cache.set(text, test);
  return test;
}

export function remoteTerms(text: string): RemoteTerms {
  const q = parseQuery(text);
  return { text: q.words.join(" ") || undefined, from: q.from[0], to: q.to[0], subject: q.subject[0], after: q.after, before: q.before, unread: q.unread, starred: q.starred, attachment: q.attachment };
}
