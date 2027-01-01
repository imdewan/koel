import type { Address, Act, Automation, Category, Noted, Tag, Test } from "./types.ts";

/** What automations are made of, and how they are checked. Nothing here talks to a server or a model. */

export type Facts = { from: Address; to: Address[]; cc: Address[]; subject: string; snippet: string; files: number; unsub?: unknown; /** Somebody this person has written to. */ known: boolean; cat: Category };

export const FIELDS: Record<Test["field"], { name: string; /** Needs something typed in. */ text?: true; hint?: string }> = {
  from: { name: "Sender", text: true, hint: "stripe.com, Maya" },
  to: { name: "Sent to", text: true, hint: "billing@" },
  subject: { name: "Subject", text: true, hint: "invoice, receipt" },
  words: { name: "Subject or first lines", text: true, hint: "unpaid, overdue" },
  tab: { name: "Tab", text: true },
  file: { name: "Has an attachment" },
  list: { name: "Is a newsletter or list" },
  stranger: { name: "Is from someone new" },
};
export const ACTS: Record<Act["do"], string> = { tag: "Tag it", tab: "Sort it into", read: "Mark it read", star: "Star it", done: "Mark it done", remind: "Remind me", draft: "Draft a reply", trash: "Move it to Trash" };
export const WAITS: [number, string][] = [[3, "in 3 hours"], [24, "tomorrow"], [72, "in 3 days"], [168, "in a week"], [720, "in a month"]];
const TABS: Record<Category, string> = { important: "Important", other: "Other", news: "News", promo: "Promotions", money: "Transactions", social: "Social" };

const values = (t: Test): string[] => t.value.toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
const person = (a: Address): string => `${a.name} ${a.email}`.toLowerCase();

export function fits(t: Test, m: Facts): boolean {
  const any = (text: string) => values(t).some((v) => text.includes(v));
  const yes = (() => {
    switch (t.field) {
      case "from": return any(person(m.from));
      case "to": return [...m.to, ...m.cc].some((a) => any(person(a)));
      case "subject": return any(m.subject.toLowerCase());
      case "words": return any(`${m.subject}\n${m.snippet}`.toLowerCase());
      case "tab": return values(t).includes(m.cat);
      case "file": return m.files > 0;
      case "list": return !!m.unsub;
      case "stranger": return !m.known;
    }
  })();
  return yes !== !!t.not;
}

/** Whether the fixed conditions hold. With `ai` the model still has the last word. */
export const passes = (a: Pick<Automation, "tests" | "any">, m: Facts): boolean => !a.tests.length || (a.any ? a.tests.some((t) => fits(t, m)) : a.tests.every((t) => fits(t, m)));

/** What is missing before it can be saved, or null. */
export function lacking(a: Pick<Automation, "tests" | "ai" | "acts">): string | null {
  if (!a.tests.length && !a.ai?.trim()) return "Say which mail this is for.";
  const empty = a.tests.find((t) => FIELDS[t.field].text && !values(t).length);
  if (empty) return `Fill in “${FIELDS[empty.field].name}”, or remove it.`;
  if (!a.acts.length) return "Say what should happen.";
  if (a.acts.some((x) => x.do === "tag" && !x.tag)) return "Pick a tag.";
  if (a.acts.some((x) => x.do === "draft" && !x.say.trim())) return "Say what the draft should be about.";
  // A model can be wrong, and a person may not look in Trash before it is emptied.
  if (a.ai?.trim() && a.acts.some((x) => x.do === "trash")) return "Mail picked by AI cannot go to Trash by itself. Mark it done instead, or use fixed conditions.";
  return null;
}

/* In words */

const either = (xs: string[]): string => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} or ${xs.at(-1)}`);
const both = (xs: string[]): string => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

function condition(t: Test): string {
  const v = either(t.value.split(",").map((x) => x.trim()).filter(Boolean));
  const no = !!t.not;
  switch (t.field) {
    case "from": return `is ${no ? "not " : ""}from ${v}`;
    case "to": return `is ${no ? "not " : ""}sent to ${v}`;
    case "subject": return no ? `does not say ${v} in the subject` : `says ${v} in the subject`;
    case "words": return no ? `does not mention ${v}` : `mentions ${v}`;
    case "tab": return `is ${no ? "not " : ""}in ${either(values(t).map((x) => TABS[x as Category] ?? x))}`;
    case "file": return no ? "has no attachment" : "has an attachment";
    case "list": return no ? "is not a newsletter" : "is a newsletter";
    case "stranger": return no ? "is from someone you know" : "is from someone new";
  }
}
function action(x: Act, tags: Tag[]): string {
  switch (x.do) {
    case "tag": return `tag it ${tags.find((t) => t.id === x.tag)?.name ?? "with a tag that is gone"}`;
    case "tab": return `sort it into ${TABS[x.tab]}`;
    case "read": return "mark it read";
    case "star": return "star it";
    case "done": return "mark it done";
    case "trash": return "move it to Trash";
    case "remind": return `bring it back ${WAITS.find(([h]) => h === x.hours)?.[1] ?? `in ${x.hours} hours`}`;
    case "draft": return "draft a reply";
  }
}
/** "When mail is from stripe.com and has an attachment, tag it Receipts and mark it done." */
export function inWords(a: Pick<Automation, "tests" | "any" | "ai" | "acts">, tags: Tag[]): string {
  const when = [...a.tests.map(condition)];
  const joined = a.any ? either(when) : both(when);
  const ai = a.ai?.trim().replace(/[.\s]+$/, "");
  const first = [joined && `mail ${joined}`, ai && (joined ? `AI finds that it is ${lower(ai)}` : `mail is ${lower(ai)}`)].filter(Boolean).join(", and ");
  return `When ${first || "mail arrives"}, ${both(a.acts.map((x) => action(x, tags))) || "do nothing yet"}.`;
}
const lower = (s: string): string => (/^[A-Z][a-z ]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/* Notes on single messages */

/** A short, steady name for a message. 53 bits are plenty for the few thousand that are kept. */
export function noteId(acc: string, mid: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < mid.length; i++) {
    const c = mid.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${acc}.${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

const MOST = 2500;
/** Those that only say "looked at" matter for a short while: until every device has seen that mail. */
const MOST_LOOKED = 300;
const says = (n: Noted): boolean => !!(n.g?.length || n.c || n.r?.length);

/** Two copies of the same notes. What ran stays run. Who drafts was settled by whoever saved first. */
export function mergeNoted(ours: Noted[], saved: Noted[]): Noted[] {
  const by = new Map(ours.map((n) => [n.id, n]));
  for (const n of saved) {
    const o = by.get(n.id);
    if (!o) { by.set(n.id, n); continue; }
    const last = o.t > n.t ? o : n;
    const r = [...new Set([...(n.r ?? []), ...(o.r ?? [])])];
    by.set(n.id, { ...last, ...(r.length ? { r } : {}), ...(n.s || o.s ? { s: 1 as const } : {}), ...(n.d || o.d ? { d: n.d ?? o.d } : {}) });
  }
  return trimNoted([...by.values()]);
}
export function trimNoted(list: Noted[]): Noted[] {
  if (list.length <= MOST_LOOKED) return list;
  let full = 0, looked = 0;
  return [...list].sort((a, b) => b.t - a.t).filter((n) => (says(n) ? ++full <= MOST : ++looked <= MOST_LOOKED));
}

/* From a model's answer to something that can run. It is checked like any other input. */

const word = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
export type Sketch = { name: string; tests: Test[]; any: boolean; ai: string; acts: (Exclude<Act, { do: "tag" }> | { do: "tag"; name: string })[]; unsure: string };

export function sketchOf(d: Record<string, unknown>): Sketch {
  const rows = (v: unknown) => (Array.isArray(v) ? v.slice(0, 8).filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
  const tests = rows(d.tests).flatMap((t): Test[] => {
    const field = t.field as Test["field"];
    if (!Object.hasOwn(FIELDS, String(field))) return [];
    const value = FIELDS[field].text ? word(t.value, 200) : "";
    if (FIELDS[field].text && !value) return [];
    return [{ field, value: field === "tab" ? value.toLowerCase().replace(/^promo\w*/, "promo").replace(/^(transactions?|receipts?)$/, "money") : value, ...(t.not === true ? { not: true as const } : {}) }];
  });
  const acts = rows(d.acts).flatMap((a): Sketch["acts"] => {
    switch (a.do) {
      case "tag": return word(a.tag, 30) ? [{ do: "tag", name: word(a.tag, 30) }] : [];
      case "tab": return Object.hasOwn(TABS, String(a.tab)) ? [{ do: "tab", tab: a.tab as Category }] : [];
      case "read": case "star": case "done": case "trash": return [{ do: a.do }];
      case "remind": {
        const hours = Math.round(Number(a.hours));
        return hours > 0 ? [{ do: "remind", hours: Math.min(hours, 24 * 365) }] : [];
      }
      case "draft": return [{ do: "draft", say: word(a.say, 400) || "a fitting short answer" }];
      default: return [];
    }
  });
  return { name: word(d.name, 40), tests, any: d.any === true && tests.length > 1, ai: word(d.ai, 300).replace(/^(that\s+)?(the|this)\s+(e-?mail|mail|message)\s+is\s+/i, ""), acts, unsure: word(d.unsure, 200) };
}

/* Something to start with */

export const TAG_IDEAS: { name: string; what: string; color: Tag["color"]; reply?: true }[] = [
  { name: "Needs reply", what: "A person wrote to me and is waiting for my answer or decision. Not automatic mail.", color: "clay", reply: true },
  { name: "Receipts", what: "Receipts, invoices, bills and payment confirmations.", color: "moss" },
  { name: "Travel", what: "Flights, trains, hotels, bookings and changes to a trip.", color: "blue" },
  { name: "Meetings", what: "Invitations, and mail that plans, moves or cancels a meeting or call.", color: "violet" },
  { name: "Deliveries", what: "Parcels and orders on their way, with tracking or a delivery time.", color: "amber" },
  { name: "Cold pitches", what: "Strangers who want to sell me something, recruit me or get a meeting.", color: "rose" },
];
