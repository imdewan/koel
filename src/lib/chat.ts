import { ACTS, type Sketch } from "../../shared/automations.ts";
import type { Account, AiDigest, AiPlan, AiStep, Automation } from "../../shared/types.ts";
import { markAllRead, markDone, remind, returnToInbox, setStar, setUnread, spam, trash, undoable, unsubscribe } from "./actions.ts";
import { aiReady, answerFrom, ask, mailFor, ranges, said, settle, write } from "./ai.ts";
import { building, judge, ruleFrom, saveRule, setTag, tagNamed, withSorting } from "./automate.ts";
import { allThreads, type Msg, people, type Person, type Thread, thread } from "./mailbox.ts";
import { compose, newMessage, patchDraft } from "./outbox.ts";
import { compile } from "./search.ts";
import { session, vault } from "./session.ts";
import { createStore } from "./store.ts";
import { narrow, ui } from "./ui.ts";
import { asHtml } from "./words.ts";
import { fullDate } from "./when.ts";

/**
 * Talking with the assistant. What to do is decided from the person's words alone: the model that
 * decides never sees a mail, so no mail can ask for anything. Small things happen at once and can
 * be undone. Before anything bigger, a card shows what it touches and waits for a yes.
 */

export type Line = { tid: string; line: string; need: boolean };
export type Option = { label: string; run?: () => void };
export type Part =
  | { kind: "text"; text: string; model?: string; error?: true; again?: () => void }
  | { kind: "mails"; text: string; ids: string[]; model?: string }
  | { kind: "digest"; need: Line[]; rest: Line[]; bulk: { n: number; from: string[] }; /** Left out because there were too many. */ more: number; ids: string[]; note: string; model: string }
  | { kind: "ask"; question: string; options: Option[]; picked?: string }
  | { kind: "approve"; title: string; note: string; yes: string; ids: string[]; /** Why AI picked each of them. */ why?: Record<string, string>; state: "open" | "yes" | "no"; run: (ids: string[]) => void }
  | { kind: "did"; text: string; note?: string; undo: (() => void) | null; undone?: boolean }
  | { kind: "rule"; rule: Automation; unsure: string; state: "open" | "on" | "edit" | "no" };
export type Turn = { id: number; me?: string; parts: Part[] };
/** `where` is null for every account, or the id of a profile or an account. */
export const chat = createStore<{ turns: Turn[]; step: string | null; where: string | null }>({ turns: [], step: null, where: null });

let next = 1;
let running: AbortController | null = null;
/** The mail of the step before, for "mark those read". */
let last: string[] = [];
let lastAnswer = "";
/** How the reader asked Koel to talk, for as long as this conversation lasts. */
let style = "";

const show = (step: string | null) => chat.set({ step });
function add(part: Part): void {
  chat.set((s) => {
    const turns = [...s.turns];
    const now = turns.at(-1);
    if (now && now.me === undefined) turns[turns.length - 1] = { ...now, parts: [...now.parts, part] };
    else turns.push({ id: next++, parts: [part] });
    return { turns };
  });
}
/** Parts change when somebody answers them. */
function change(old: Part, now: Partial<Part>): void {
  chat.set((s) => ({ turns: s.turns.map((t) => (t.parts.includes(old) ? { ...t, parts: t.parts.map((p) => (p === old ? ({ ...p, ...now } as Part) : p)) } : t)) }));
}

export function stopChat(): void {
  running?.abort();
  running = null;
  show(null);
}
export function newChat(): void {
  stopChat();
  last = [];
  lastAnswer = style = "";
  after = null;
  chat.set({ turns: [] });
}

/* Which mail */

const accountsHere = (): Account[] => {
  const { where } = chat.get();
  return vault().accounts.filter((a) => !where || a.id === where || a.profileId === where);
};
const placeName = (): string => {
  const { where } = chat.get();
  const v = vault();
  return where ? (v.profiles.find((p) => p.id === where)?.name ?? v.accounts.find((a) => a.id === where)?.email ?? "") : "all accounts";
};

/** Without a folder, only the inbox is meant. Looking is allowed everywhere else too. */
function matching(query: string, everywhere = false): Thread[] {
  const accs = new Set(accountsHere().map((a) => a.id));
  const named = /\bin:/i.test(query);
  const fits = query.trim() ? compile(query) : () => true;
  const out: Thread[] = [];
  for (const t of allThreads()) {
    if (!accs.has(t.acc)) continue;
    if (!named && (everywhere ? t.roles.has("junk") || t.roles.has("trash") : !t.roles.has("inbox"))) continue;
    if (t.msgs.every((m) => m.draft)) continue;
    if (fits(t)) out.push(t);
  }
  return out.sort((a, b) => b.date - a.date);
}
const unread = (): Thread[] => matching("is:unread");
const MOST_JUDGED = 200;

/** The mail a step is about. When words could not say it, a model reads each one and says why. */
async function pick(s: AiStep, signal: AbortSignal, everywhere = false): Promise<{ threads: Thread[]; why?: Record<string, string>; left: number }> {
  const pool = s.same ? last.map((id) => thread(id)).filter((t): t is Thread => !!t) : matching(s.query, everywhere);
  if (!s.about) return { threads: pool, left: 0 };
  const some = pool.slice(0, MOST_JUDGED);
  show(`Reading ${some.length} ${some.length === 1 ? "message" : "messages"}`);
  const verdicts = await judge(some.map((t) => t.inbound ?? t.last), [{ name: "Match", what: s.about }], false, signal);
  const why: Record<string, string> = {};
  const threads = some.filter((t, i) => verdicts[i]?.labels.length && ((why[t.id] = verdicts[i]!.why), true));
  return { threads, why, left: pool.length - some.length };
}

/* What it can do */

const many = (n: number): string => (n === 1 ? "1 conversation" : `${n} conversations`);
/** More than this at once is shown first, even if it could be undone. */
const FEW = 20;

type Deed = { title: (n: number, s: AiStep) => string; yes: string; done: (n: number, s: AiStep) => string; /** Always wait for a yes. */ big?: true; /** Never wait, however many. */ small?: true; fits?: (t: Thread) => boolean; run: (ids: string[], s: AiStep) => void };
const DEEDS: Partial<Record<AiStep["do"], Deed>> = {
  read: { title: (n) => `Mark ${many(n)} read?`, yes: "Mark read", done: (n) => `Marked ${many(n)} read.`, small: true, fits: (t) => t.unread, run: markAllRead },
  unread: { title: (n) => `Mark ${many(n)} unread?`, yes: "Mark unread", done: (n) => `Marked ${many(n)} unread.`, fits: (t) => !t.unread, run: setUnread },
  done: { title: (n) => `Mark ${many(n)} done?`, yes: "Mark done", done: (n) => `Marked ${many(n)} done. They are out of the inbox.`, fits: (t) => t.roles.has("inbox"), run: markDone },
  inbox: { title: (n) => `Move ${many(n)} back to the inbox?`, yes: "Move to inbox", done: (n) => `Moved ${many(n)} to the inbox.`, fits: (t) => !t.roles.has("inbox"), run: returnToInbox },
  star: { title: (n) => `Star ${many(n)}?`, yes: "Star", done: (n) => `Starred ${many(n)}.`, fits: (t) => !t.starred, run: (ids) => setStar(ids, true) },
  unstar: { title: (n) => `Remove the star from ${many(n)}?`, yes: "Remove stars", done: (n) => `Removed the star from ${many(n)}.`, fits: (t) => t.starred, run: (ids) => setStar(ids, false) },
  tag: { title: (n, s) => `Tag ${many(n)} ${s.tag}?`, yes: "Add tag", done: (n, s) => `Tagged ${many(n)} ${s.tag}.`, run: (ids, s) => setTag(ids, tagNamed(s.tag).id, true) },
  untag: { title: (n, s) => `Remove ${s.tag} from ${many(n)}?`, yes: "Remove tag", done: (n, s) => `Removed ${s.tag} from ${many(n)}.`, run: (ids, s) => { const t = vault().tags.find((x) => x.name.toLowerCase() === s.tag.toLowerCase()); if (t) setTag(ids, t.id, false); } },
  remind: { title: (n, s) => `Bring ${many(n)} back ${fullDate(new Date(s.at).getTime())}?`, yes: "Remind me", done: (n, s) => `${many(n)} will be back ${fullDate(new Date(s.at).getTime())}.`, run: (ids, s) => remind(ids, new Date(s.at), false) },
  trash: { title: (n) => `Move ${many(n)} to Trash?`, yes: "Move to Trash", done: (n) => `Moved ${many(n)} to Trash.`, big: true, run: trash },
  spam: { title: (n) => `Report ${many(n)} as spam?`, yes: "Report spam", done: (n) => `Reported ${many(n)} as spam.`, big: true, run: spam },
  unsubscribe: { title: (n) => `Unsubscribe from ${n === 1 ? "this sender" : `${n} senders`}?`, yes: "Unsubscribe", done: (n) => `Asked ${n === 1 ? "the sender" : `${n} senders`} to stop.`, big: true, fits: (t) => t.msgs.some((m) => m.unsub), run: (ids) => ids.forEach((id) => void unsubscribe(id)) },
};
const NOTES: Partial<Record<AiStep["do"], string>> = {
  trash: "You can undo it here. Your mail provider empties Trash by itself after a while.",
  spam: "Mail from these senders will land in Spam more often.",
  unsubscribe: "Koel asks each sender to take you off the list, and marks the mail done. This cannot be undone.",
};

async function act(s: AiStep, signal: AbortSignal): Promise<void> {
  const deed = DEEDS[s.do]!;
  if ((s.do === "tag" || s.do === "untag") && !s.tag) return add({ kind: "ask", question: "Which tag?", options: vault().tags.slice(0, 4).map((t) => ({ label: t.name })) });
  if (s.do === "remind" && !(new Date(s.at).getTime() > Date.now())) return add({ kind: "ask", question: "When should it come back?", options: [{ label: "Tomorrow morning" }, { label: "On Monday" }, { label: "In a week" }] });
  const { threads, why, left } = await pick(s, signal);
  let hits = threads.filter((t) => !deed.fits || deed.fits(t));
  // One letter is enough to leave a list.
  if (s.do === "unsubscribe") hits = [...new Map(hits.map((t) => [(t.inbound ?? t.last).from.email.toLowerCase(), t])).values()];
  const ids = hits.map((t) => t.id);
  if (!ids.length) return add({ kind: "text", text: s.do === "read" && !s.about ? "Everything is read already." : "There is no mail like that." });
  last = ids;
  const run = (chosen: string[]) => {
    const undo = undoable(() => deed.run(chosen, s));
    // The chat says it, so the corner does not have to.
    ui.set({ toasts: [] });
    add({ kind: "did", text: deed.done(chosen.length, s), undo, ...(s.do === "read" && vault().settings.historyDays < 3650 ? { note: "Older mail that is not on this device stays as it is." } : {}) });
  };
  const careful = vault().settings.aiAsk === "all" || deed.big || !!why || (!deed.small && ids.length > FEW);
  if (!careful) return run(ids);
  const note = [why ? "AI picked these. Take out any that do not belong." : "", NOTES[s.do] ?? "", left ? `It read the newest ${MOST_JUDGED}. ${left} older ones were left alone.` : ""].filter(Boolean).join(" ");
  add({ kind: "approve", title: deed.title(ids.length, s), note, yes: deed.yes, ids, ...(why ? { why } : {}), state: "open", run });
}
export const titleFor = (p: Extract<Part, { kind: "approve" }>, n: number): string => p.title.replace(many(p.ids.length), many(n)).replace(`${p.ids.length} senders`, n === 1 ? "1 sender" : `${n} senders`);
export function settleCard(p: Extract<Part, { kind: "approve" }>, ids: string[] | null): void {
  if (p.state !== "open") return;
  change(p, { state: ids?.length ? "yes" : "no", ...(ids?.length ? { ids, title: titleFor(p, ids.length) } : {}) });
  const more = after;
  after = null;
  if (!ids?.length) return;
  last = ids;
  p.run(ids);
  if (more?.steps.length) void go((signal) => through(more.steps, more.text, signal));
}
export function undoPart(p: Extract<Part, { kind: "did" }>): void {
  if (!p.undo || p.undone) return;
  p.undo();
  ui.set({ toasts: [] });
  change(p, { undone: true });
}

/* Going through mail */

const MOST_READ = 160;
const AT_ONCE = 20;
const latest = (t: Thread): Msg => t.msgs.findLast((m) => !m.seen && !m.draft) ?? t.inbound ?? t.last;

async function digest(s: AiStep, signal: AbortSignal): Promise<void> {
  const { threads } = await pick({ ...s, query: s.query || "is:unread" }, signal);
  if (!threads.length) return add({ kind: "text", text: /is:unread/.test(s.query || "is:unread") ? "Nothing is unread. You are all caught up." : "There is no mail like that." });
  last = threads.map((t) => t.id);
  const asked = /\b(category|tab|from|subject|tag):/i.test(s.query) || s.same || !!s.about;
  const letters = asked ? threads : threads.filter((t) => t.cat !== "news" && t.cat !== "promo");
  const read = (letters.length ? letters : threads).slice(0, MOST_READ);
  const bulk = letters.length ? threads.filter((t) => !letters.includes(t)) : [];
  const parts: Thread[][] = [];
  for (let i = 0; i < read.length; i += AT_ONCE) parts.push(read.slice(i, i + AT_ONCE));
  let done = 0;
  let model = "";
  let trouble = "";
  const lines = new Map<string, Line>();
  const tell = () => show(read.length > AT_ONCE ? `Read ${done} of ${read.length} unread conversations` : `Reading ${many(read.length)}`);
  tell();
  const queue = [...parts];
  const work = async () => {
    for (let part = queue.shift(); part; part = queue.shift()) {
      const msgs = part.map(latest);
      try {
        await settle(msgs, 8000);
        const r = await ask<AiDigest>("digest", { style, mails: msgs.map((m) => mailFor(m, 1100)) }, signal);
        model = r.model;
        for (const x of r.data.items) if (part[x.n - 1]) lines.set(part[x.n - 1].id, { tid: part[x.n - 1].id, line: x.line, need: x.need });
      } catch (err) {
        if (signal.aborted) throw err;
        trouble = said(err);
      }
      done += part.length;
      tell();
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  if (!lines.size) throw new Error(trouble || "That did not work. Try again.");
  // Whatever could not be read still shows up, by its subject.
  const all = read.map((t) => lines.get(t.id) ?? { tid: t.id, line: latest(t).subject || latest(t).snippet, need: false });
  const senders = new Map<string, number>();
  for (const t of bulk) { const a = (t.inbound ?? t.last).from; senders.set(a.name || a.email, (senders.get(a.name || a.email) ?? 0) + 1); }
  add({
    kind: "digest", need: all.filter((x) => x.need), rest: all.filter((x) => !x.need), model, ids: threads.map((t) => t.id), more: letters.length > read.length ? letters.length - read.length : 0,
    bulk: { n: bulk.length, from: [...senders].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n]) => n) }, note: trouble && lines.size < read.length ? `Some could not be read: ${trouble}` : "",
  });
}
export function readDigest(p: Extract<Part, { kind: "digest" }>): void {
  const ids = p.ids.filter((id) => thread(id)?.unread);
  if (!ids.length) return add({ kind: "text", text: "Those are read already." });
  const undo = undoable(() => markAllRead(ids));
  ui.set({ toasts: [] });
  add({ kind: "did", text: `Marked ${many(ids.length)} read.`, undo });
}

/* Writing a mail */

/** Everyone a name could mean. An address means itself. */
function whoIs(name: string): Person[] {
  if (/^\S+@\S+\.\S+$/.test(name)) return [{ name: "", email: name, score: 0 }];
  const words = name.toLowerCase().split(/\s+/).filter(Boolean);
  return people().filter((p) => words.every((w) => `${p.name} ${p.email}`.toLowerCase().split(/[\s@._-]+/).some((x) => x.startsWith(w)))).slice(0, 4);
}
async function compose_(s: AiStep, signal: AbortSignal, known: Person[] = []): Promise<void> {
  const names = s.to.split(/\s*[,;]\s*|\s+and\s+/).filter(Boolean);
  const to = [...known];
  for (const [i, name] of names.slice(known.length).entries()) {
    const found = whoIs(name);
    if (found.length > 1 && found[0].score < found[1].score * 4) {
      const settled = [...to];
      return add({ kind: "ask", question: `Which ${name}?`, options: found.map((p) => ({ label: p.name ? `${p.name}, ${p.email}` : p.email, run: () => void go(async (sig) => { await compose_({ ...s, to: names.join(",") }, sig, [...settled, p]); }) })) });
    }
    if (found[0]) to.push(found[0]);
    else if (names.length > known.length + i) return add({ kind: "text", text: `I do not know an address for ${name}. Write it out, and I will start the mail.` });
  }
  const from = accountsHere()[0];
  if (!from) return add({ kind: "text", text: "Add an email account first." });
  show("Writing");
  const list = to.map(({ name, email }) => ({ name, email }));
  let text = "";
  await write({ acc: from.id, to: list, subject: s.subject, say: s.say, signature: "" }, signal, (all) => { text = all; });
  const before = compose.get().active;
  const d = newMessage({ accountId: from.id, to: list, subject: s.subject });
  patchDraft(d.id, { html: asHtml(text) + d.html });
  compose.set({ active: before });
  add({ kind: "ask", question: `The mail${list.length ? ` to ${list.map((a) => a.name || a.email).join(", ")}` : ""} is ready. Nothing is sent until you press Send.`, options: [{ label: "Open it", run: () => { if (narrow()) closeChat(); compose.set({ active: d.id }); } }] });
}

/* The conversation */

/** What the planner hears about earlier turns. Only what was asked and done, never what some mail said. */
function history(): { me: boolean; text: string }[] {
  return chat.get().turns.slice(0, -1).slice(-6).map((t) => (t.me !== undefined ? { me: true, text: t.me } : { me: false, text: t.parts.map(told).join(" ") }));
}
const told = (p: Part): string => {
  switch (p.kind) {
    case "text": return p.error ? "(that failed)" : "(answered)";
    case "mails": return `(showed ${p.ids.length} mails)`;
    case "digest": return `(told the reader what is in ${p.ids.length} mails)`;
    case "ask": return `Asked: ${p.question} ${p.options.map((o) => o.label).join(" / ")}`;
    case "approve": return `(asked before doing it: ${p.title} ${p.state === "no" ? "The reader said no." : p.state === "yes" ? "The reader said yes." : ""})`;
    case "did": return `(${p.text}${p.undone ? " Then it was undone." : ""})`;
    case "rule": return p.state === "on" ? "(the automation is on)" : p.state === "no" ? "(the reader did not want the automation)" : "(made an automation for the reader to look over)";
  }
};

/** What needs no model, so it works without one, and at once. */
const ALL_READ = /^\s*(please\s+|can you\s+|ok(ay)?,?\s+|now\s+|and\s+)*mark\s+(all|everything|every\s?thing|all (of )?(my|the|them)|every (mail|email))(\s+(of\s+)?(my\s+|the\s+)?(unread\s+)?(e-?mails?|mails?|messages?|inbox(es)?))?(\s+in\s+(all|every)\s+(my\s+)?accounts?)?\s+(as\s+)?read(\s+in\s+(all|every)\s+(my\s+)?accounts?)?(\s+please)?\s*[.!]*\s*$/i;

export const simple = (words: string): boolean => ALL_READ.test(words);

async function go(work: (signal: AbortSignal) => Promise<void>): Promise<void> {
  running?.abort();
  const mine = (running = new AbortController());
  const signal = AbortSignal.any([mine.signal, AbortSignal.timeout(240_000)]);
  show("Thinking");
  try {
    await work(signal);
  } catch (err) {
    if (!mine.signal.aborted) add({ kind: "text", text: said(err), error: true, again: () => void go(work) });
  } finally {
    if (running === mine) {
      running = null;
      show(null);
    }
  }
}

export async function say(words: string): Promise<void> {
  const text = words.trim();
  if (!text) return;
  chat.set((s) => ({ turns: [...s.turns, { id: next++, me: text, parts: [] }] }));
  if (simple(text)) {
    const step: AiStep = { do: "read", query: "is:unread", about: "", same: false, tag: "", at: "", to: "", subject: "", say: "", options: [] };
    return go((signal) => act(step, signal));
  }
  await go(async (signal) => {
    const counts = new Map<string, number>();
    for (const t of unread()) counts.set(t.acc, (counts.get(t.acc) ?? 0) + 1);
    const v = vault();
    const { data } = await ask<AiPlan>("plan", {
      say: text, before: history(), style, scope: placeName(), ranges: ranges(), tags: v.tags.map((t) => ({ name: t.name })),
      accounts: accountsHere().map((a) => ({ email: a.email, unread: counts.get(a.id) ?? 0, ...(v.profiles.length > 1 ? { profile: v.profiles.find((p) => p.id === a.profileId)?.name } : {}) })),
    }, signal);
    style = data.style;
    if (!data.steps.length) return add({ kind: "text", text: "I did not get that. Say it another way?" });
    await through(data.steps, text, signal);
  });
}

/** What still has to happen once an open card is answered with yes. */
let after: { steps: AiStep[]; text: string } | null = null;
async function through(steps: AiStep[], text: string, signal: AbortSignal): Promise<void> {
  after = null;
  for (const [i, s] of steps.entries()) {
    if (signal.aborted) return;
    await take(s, text, signal);
    const now = chat.get().turns.at(-1)?.parts.at(-1);
    if (now?.kind === "ask") return;
    if (now?.kind === "approve" && now.state === "open") {
      after = { steps: steps.slice(i + 1), text };
      return;
    }
  }
}

async function take(s: AiStep, text: string, signal: AbortSignal): Promise<void> {
  if (DEEDS[s.do]) return act(s, signal);
  switch (s.do) {
    case "ask": return add({ kind: "ask", question: s.say, options: s.options.map((label) => ({ label })) });
    case "talk": return add({ kind: "text", text: s.say || "All right." });
    case "digest": return digest(s, signal);
    case "answer": {
      const r = await answerFrom(s.say || text, new Set(accountsHere().map((a) => a.id)), lastAnswer, signal, show, style);
      lastAnswer = r.answer;
      if (r.sources.length) last = [...new Set(r.sources.map((m) => m.tid))];
      return add(r.sources.length ? { kind: "mails", text: r.answer, ids: last, model: r.model } : { kind: "text", text: r.answer, model: r.model });
    }
    case "show": {
      const { threads } = await pick(s, signal, true);
      if (!threads.length) return add({ kind: "text", text: "There is no mail like that." });
      last = threads.map((t) => t.id);
      return add({ kind: "mails", text: threads.length === 1 ? "Found one." : `Found ${threads.length}.`, ids: last });
    }
    case "write": return compose_(s, signal);
    case "rule": {
      show("Putting it together");
      const { data: sketch } = await ask<Sketch>("rule", { say: s.say || text, tags: vault().tags.map((t) => ({ name: t.name })) }, signal);
      if (!sketch.acts.length) return add({ kind: "ask", question: sketch.unsure || "What should happen with that mail?", options: [{ label: ACTS.tag }, { label: ACTS.done }, { label: ACTS.star }] });
      const { where } = chat.get();
      return add({ kind: "rule", rule: ruleFrom(sketch, where ? accountsHere().map((a) => a.id) : []), unsure: sketch.unsure, state: "open" });
    }
  }
}
export function choose(p: Extract<Part, { kind: "ask" }>, o: Option): void {
  if (p.picked) return;
  change(p, { picked: o.label });
  if (o.run) return o.run();
  void say(o.label);
}

/* A new automation never starts by itself: the card is the question. */

export function startRule(p: Extract<Part, { kind: "rule" }>): void {
  if (p.state !== "open") return;
  const run = () => { change(p, { state: "on" }); saveRule({ ...p.rule, on: true }); };
  // Judging every new mail needs a yes of its own, which is given once.
  if (p.rule.ai) withSorting(run);
  else run();
}
export function dropRule(p: Extract<Part, { kind: "rule" }>): void {
  if (p.state === "open") change(p, { state: "no" });
}
export function editRule(p: Extract<Part, { kind: "rule" }>): void {
  if (p.state !== "open") return;
  change(p, { state: "edit" });
  building.set({ now: p.rule });
  ui.set({ settings: "automations", overlay: null, ...(narrow() ? { chat: false } : {}) });
}

/** Open it next to the mail, and ask right away if there is something to ask. */
export function openChat(start?: string): void {
  ui.set({ chat: true, overlay: null });
  setTimeout(() => document.querySelector<HTMLTextAreaElement>(".chat textarea")?.focus());
  if (start && aiReady()) void say(start);
}
export const closeChat = (): void => ui.set({ chat: false });

/** Nothing said about someone's mail outlives the open vault. */
session.subscribe(() => {
  if (session.get().status === "open" || (!chat.get().turns.length && !running)) return;
  newChat();
  chat.set({ where: null });
  closeChat();
});
