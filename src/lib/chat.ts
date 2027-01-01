import { ROW_STYLES } from "./rows.ts";
import { ACTS, type Sketch } from "../../shared/automations.ts";
import type { Account, AiDigest, AiPlan, AiStep, Automation, Category, Settings } from "../../shared/types.ts";
import { newId } from "../../shared/types.ts";
import { markAllRead, markDone, moveTo, remind, returnToInbox, setStar, setUnread, sortSender, spam, trash, undoable, unsubscribe } from "./actions.ts";
import { aiReady, answerFrom, ask, mailFor, ranges, rewrite, said, settle, sumUp, write } from "./ai.ts";
import { building, deleteRule, deleteTag, judge, ruleFrom, saveRule, setTag, tagNamed, withSorting } from "./automate.ts";
import { caps, commands, folderCommands, runCommand, titleOf } from "./commands.ts";
import { dissolve } from "./dither.ts";
import { allThreads, index, type Msg, people, type Person, type Thread, thread } from "./mailbox.ts";
import { compose, type Draft, htmlToPlain, newMessage, patchDraft, reply, send, sendLater, undoSend } from "./outbox.ts";
import { compile } from "./search.ts";
import { session, update, vault } from "./session.ts";
import { createStore } from "./store.ts";
import { placesFor } from "./tabs.ts";
import { narrow, ui } from "./ui.ts";
import { asHtml } from "./words.ts";
import { fullDate } from "./when.ts";

/**
 * Talking with the assistant. What to do is decided from the person's words alone: the model that
 * decides never sees a mail, so no mail can ask for anything. Small things happen at once and can
 * be undone. Before anything bigger, a card shows what it touches and waits for a yes. A mail only
 * goes out when the person presses Send, or says so about the one on the card.
 */

export type Line = { tid: string; line: string; need: boolean };
export type Option = { label: string; run?: () => void };
/** What still has to happen once a card is answered with yes. */
type Rest = { steps: AiStep[]; text: string };
export type Part =
  | { kind: "text"; text: string; model?: string; /** It was on screen already while it was written. */ seen?: true; error?: true; again?: () => void }
  | { kind: "mails"; text: string; ids: string[]; model?: string; seen?: true }
  | { kind: "digest"; need: Line[]; rest: Line[]; bulk: { n: number; from: string[] }; /** Left out because there were too many. */ more: number; ids: string[]; note: string; model: string }
  | { kind: "ask"; question: string; options: Option[]; picked?: string }
  | { kind: "approve"; title: string; note: string; yes: string; ids: string[]; /** Taken off the list by hand. */ out: string[]; /** Why AI picked each of them. */ why?: Record<string, string>; state: "open" | "yes" | "no"; run: (ids: string[], turn: number) => void; then?: Rest }
  | { kind: "did"; text: string; note?: string; undo: (() => void) | null; undone?: boolean }
  | { kind: "draft"; id: string; at: string; /** Who it went to. */ who?: string; /** Replaced by a newer card: old. */ state: "open" | "sent" | "later" | "old" }
  | { kind: "rule"; rule: Automation; unsure: string; state: "open" | "on" | "edit" | "no" }
  | { kind: "rules" }
  | { kind: "help" };
/** What was asked, and everything that came of it. */
export type Turn = { id: number; me?: string; /** Said while the one before was still being answered. */ waiting?: true; parts: Part[] };
/** `where` is null for every account, or the id of a profile or an account. `at` is the turn that `step` and `live` belong to. */
export const chat = createStore<{ turns: Turn[]; step: string | null; at: number | null; live: string; where: string | null }>({ turns: [], step: null, at: null, live: "", where: null });

type Run = { turn: number; signal: AbortSignal };
type Job = { turn: number; work: (r: Run) => Promise<void> };

let next = 1;
/** One at a time, in the order they were said. */
const jobs: Job[] = [];
let busy: { turn: number; stop: AbortController } | null = null;
/** The mail of the step before, for "mark those read". */
let last: string[] = [];
let lastAnswer = "";
/** How the reader asked Koel to talk, for as long as this conversation lasts. */
let style = "";

const edit = (id: number, now: (t: Turn) => Turn): void => chat.set((s) => ({ turns: s.turns.map((t) => (t.id === id ? now(t) : t)) }));
const put = (turn: number, part: Part): void => edit(turn, (t) => ({ ...t, parts: [...t.parts, part] }));
/** From a run that was stopped, nothing comes any more. */
const add = (r: Run, part: Part): void => void (r.signal.aborted || put(r.turn, part));
const show = (r: Run, step: string): void => void (r.signal.aborted || chat.set({ step }));
const turnOf = (p: Part): number => chat.get().turns.find((t) => t.parts.includes(p))?.id ?? -1;
/** Parts change when somebody answers them. */
function change(old: Part, now: Partial<Part>): void {
  chat.set((s) => ({ turns: s.turns.map((t) => (t.parts.includes(old) ? { ...t, parts: t.parts.map((p) => (p === old ? ({ ...p, ...now } as Part) : p)) } : t)) }));
}

async function pump(): Promise<void> {
  if (busy) return;
  const job = jobs.shift();
  if (!job) return chat.set({ step: null, at: null, live: "" });
  const mine = (busy = { turn: job.turn, stop: new AbortController() });
  const r: Run = { turn: job.turn, signal: AbortSignal.any([mine.stop.signal, AbortSignal.timeout(240_000)]) };
  edit(job.turn, ({ waiting: _was, ...t }) => t);
  chat.set({ step: "Thinking", at: job.turn, live: "" });
  try {
    await job.work(r);
  } catch (err) {
    if (!mine.stop.signal.aborted) {
      const part: Part = { kind: "text", text: said(err), error: true, again: () => { edit(job.turn, (t) => ({ ...t, parts: t.parts.filter((p) => !(p.kind === "text" && p.error)) })); start(job); } };
      put(job.turn, part);
    }
  }
  if (busy !== mine) return;
  busy = null;
  void pump();
}
function start(job: Job, first = false): void {
  if (first) jobs.unshift(job);
  else jobs.push(job);
  void pump();
}

/** Stop what is being answered. What was said after it still gets its turn. */
export function stopChat(): void {
  if (!busy) return;
  const { turn, stop } = busy;
  const live = chat.get().live;
  stop.abort();
  busy = null;
  if (live) put(turn, { kind: "text", text: live, seen: true });
  put(turn, { kind: "text", text: "Stopped." });
  void pump();
}
/** Take back something that was said but not looked at yet. */
export function unsay(id: number): void {
  const i = jobs.findIndex((j) => j.turn === id);
  if (i < 0) return;
  jobs.splice(i, 1);
  chat.set((s) => ({ turns: s.turns.filter((t) => t.id !== id) }));
}
export function newChat(): void {
  jobs.length = 0;
  busy?.stop.abort();
  busy = null;
  last = [];
  lastAnswer = style = "";
  chat.set({ turns: [], step: null, at: null, live: "" });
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
  // Looking finds a conversation by any of its messages. Doing something goes by its newest, so "older than a month" leaves out what was answered today.
  const fits = query.trim() ? compile(query, everywhere ? undefined : (t) => t.inbound?.date ?? t.date) : () => true;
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

/** What is selected, or else what is open. */
const onScreen = (): string[] => {
  const s = ui.get();
  return (s.selected.size ? [...s.selected] : s.open ? [s.open] : []).filter((id) => thread(id));
};
const threadsOf = (ids: string[]): Thread[] => ids.map((id) => thread(id)).filter((t): t is Thread => !!t);

/** The mail a step is about. When words could not say it, a model reads each one and says why. */
async function pick(s: AiStep, r: Run, everywhere = false): Promise<{ threads: Thread[]; why?: Record<string, string>; left: number }> {
  const pool = s.here ? threadsOf(onScreen()) : s.same ? threadsOf(last) : matching(s.query, everywhere);
  if (!s.about) return { threads: pool, left: 0 };
  const some = pool.slice(0, MOST_JUDGED);
  show(r, `Reading ${some.length} ${some.length === 1 ? "message" : "messages"}`);
  const verdicts = await judge(some.map((t) => t.inbound ?? t.last), [{ name: "Match", what: s.about }], false, r.signal);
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
  move: { title: (n, s) => `Move ${many(n)} to ${s.what}?`, yes: "Move", done: (n, s) => `Moved ${many(n)} to ${s.what}.`, run: (ids, s) => {
    for (const acc of new Set(threadsOf(ids).map((t) => t.acc))) {
      const f = folderNamed(acc, s.what);
      if (f) moveTo(ids.filter((id) => thread(id)?.acc === acc), f.path, f.name);
    }
  } },
  trash: { title: (n) => `Move ${many(n)} to Trash?`, yes: "Move to Trash", done: (n) => `Moved ${many(n)} to Trash.`, big: true, run: trash },
  spam: { title: (n) => `Report ${many(n)} as spam?`, yes: "Report spam", done: (n) => `Reported ${many(n)} as spam.`, big: true, run: spam },
  unsubscribe: { title: (n) => `Unsubscribe from ${n === 1 ? "this sender" : `${n} senders`}?`, yes: "Unsubscribe", done: (n) => `Asked ${n === 1 ? "the sender" : `${n} senders`} to stop.`, big: true, fits: (t) => t.msgs.some((m) => m.unsub), run: (ids) => ids.forEach((id) => void unsubscribe(id)) },
};
const NOTES: Partial<Record<AiStep["do"], string>> = {
  trash: "You can undo it here. Your mail provider empties Trash by itself after a while.",
  spam: "Mail from these senders will land in Spam more often.",
  unsubscribe: "Koel asks each sender to take you off the list, and marks the mail done. This cannot be undone.",
};

/** A folder by its name as somebody would say it. */
function folderNamed(acc: string, name: string): { path: string; name: string } | undefined {
  const all = index(acc).folders.filter((f) => !f.role || f.role === "archive");
  const n = name.trim().toLowerCase();
  return n ? all.find((f) => f.name.toLowerCase() === n || f.path.toLowerCase() === n) ?? all.find((f) => f.name.toLowerCase().includes(n)) : undefined;
}
const nothing = (s: AiStep): string => (s.here && !onScreen().length ? "No mail is open or selected. Open it, and ask again." : s.same && !last.length ? "I'm not sure which mail you mean. Open it, or tell me who it is from." : "There is no mail like that.");

async function act(s: AiStep, r: Run): Promise<void> {
  const deed = DEEDS[s.do]!;
  if ((s.do === "tag" || s.do === "untag") && !s.tag) return add(r, { kind: "ask", question: "Which tag?", options: vault().tags.slice(0, 4).map((t) => ({ label: t.name })) });
  if (s.do === "remind" && !(new Date(s.at).getTime() > Date.now())) return add(r, { kind: "ask", question: "When should it come back?", options: [{ label: "Tomorrow morning" }, { label: "On Monday" }, { label: "In a week" }] });
  const { threads, why, left } = await pick(s, r);
  let hits = threads.filter((t) => !deed.fits || deed.fits(t));
  if (s.do === "move" && hits.length) {
    const has = hits.filter((t) => folderNamed(t.acc, s.what));
    if (!has.length) {
      const names = [...new Set(hits.flatMap((t) => index(t.acc).folders.filter((f) => !f.role).map((f) => f.name)))];
      if (!names.length) return add(r, { kind: "text", text: "That account has no folders of its own. A tag does the same job: say which one, and I'll add it." });
      return add(r, { kind: "ask", question: s.what ? `There's no folder called ${s.what}. Which one?` : "Which folder?", options: names.slice(0, 4).map((what) => ({ label: what, run: () => again(r.turn, { ...s, what }) })) });
    }
    hits = has;
    s = { ...s, what: folderNamed(has[0].acc, s.what)!.name };
  }
  // One letter is enough to leave a list.
  if (s.do === "unsubscribe") hits = [...new Map(hits.map((t) => [(t.inbound ?? t.last).from.email.toLowerCase(), t])).values()];
  const ids = hits.map((t) => t.id);
  if (!ids.length) return add(r, { kind: "text", text: threads.length ? NO_NEED[s.do] ?? "There is nothing to change there." : s.do === "read" && !s.about && !s.here && !s.same ? "Everything is read already." : nothing(s) });
  last = ids;
  const run = (chosen: string[], turn: number) => {
    const undo = undoable(() => deed.run(chosen, s));
    // The chat says it, so the corner does not have to.
    ui.set({ toasts: [] });
    put(turn, { kind: "did", text: deed.done(chosen.length, s), undo, ...(s.do === "read" && chosen.length > 1 && vault().settings.historyDays < 3650 ? { note: "Older mail that is not on this device stays as it is." } : {}) });
  };
  const careful = vault().settings.aiAsk === "all" || deed.big || !!why || (!deed.small && ids.length > FEW);
  if (!careful) return run(ids, r.turn);
  const note = [why ? "AI picked these. Take out any that do not belong." : "", NOTES[s.do] ?? "", left ? `It read the newest ${MOST_JUDGED}. ${left} older ones were left alone.` : ""].filter(Boolean).join(" ");
  add(r, { kind: "approve", title: deed.title(ids.length, s), note, yes: deed.yes, ids, out: [], ...(why ? { why } : {}), state: "open", run });
}
const NO_NEED: Partial<Record<AiStep["do"], string>> = { read: "That is read already.", unread: "That is unread already.", star: "It has a star already.", unstar: "There is no star on it.", done: "It is out of the inbox already.", inbox: "It is in the inbox already.", unsubscribe: "There is no way to unsubscribe in there. Reporting it as spam, or an automation that bins it, works too." };

/** Something without mail on a list. It asks first if the person wants that for everything, or if it cannot be taken back easily. */
function careful(r: Run, title: string, yes: string, big: boolean, run: () => { text: string; note?: string; undo: (() => void) | null }, note = ""): void {
  const go = (turn: number) => { const did = run(); ui.set({ toasts: [] }); put(turn, { kind: "did", ...did }); };
  if (!big && vault().settings.aiAsk !== "all") return go(r.turn);
  add(r, { kind: "approve", title, note, yes, ids: [], out: [], state: "open", run: (_ids, turn) => go(turn) });
}
export const titleFor = (p: Extract<Part, { kind: "approve" }>, n: number): string => p.title.replace(many(p.ids.length), many(n)).replace(`${p.ids.length} senders`, n === 1 ? "1 sender" : `${n} senders`);
type Card<K extends Part["kind"]> = Extract<Part, { kind: K }>;
/** `turn` is where the outcome goes: with the card, or with the "yes" that was typed below it. */
export function settleCard(p: Card<"approve">, yes: boolean, turn = turnOf(p)): void {
  if (p.state !== "open") return;
  const ids = p.ids.filter((id) => !p.out.includes(id));
  const on = yes && (!p.ids.length || ids.length > 0);
  change(p, { state: on ? "yes" : "no", ...(on && p.ids.length ? { ids, out: [], title: titleFor(p, ids.length) } : {}) });
  if (!on) return;
  if (ids.length) last = ids;
  p.run(ids, turn);
  const more = p.then;
  if (more?.steps.length) start({ turn, work: (r) => through(more.steps, more.text, r) }, true);
}
export const leaveOut = (p: Card<"approve">, id: string): void => change(p, { out: p.out.includes(id) ? p.out.filter((x) => x !== id) : [...p.out, id] });
export function undoPart(p: Card<"did">): void {
  if (!p.undo || p.undone) return;
  p.undo();
  ui.set({ toasts: [] });
  change(p, { undone: true });
}

/* Going through mail */

const MOST_READ = 160;
const AT_ONCE = 20;
const latest = (t: Thread): Msg => t.msgs.findLast((m) => !m.seen && !m.draft) ?? t.inbound ?? t.last;

async function digest(s: AiStep, r: Run): Promise<void> {
  const { signal } = r;
  const { threads } = await pick({ ...s, query: s.query || "is:unread" }, r, !!s.query);
  if (!threads.length) return add(r, { kind: "text", text: !s.here && !s.same && /is:unread/.test(s.query || "is:unread") ? "Nothing is unread. You are all caught up." : nothing(s) });
  if (threads.length === 1 && (s.here || s.same || s.query)) {
    last = [threads[0].id];
    show(r, "Reading it");
    const { model, data } = await sumUp(threads[0], signal);
    return add(r, { kind: "text", model, text: [data.summary, ...data.asks.map((a) => `- ${a.what}${a.by ? ` (by ${new Date(`${a.by}T12:00`).toLocaleDateString(undefined, { day: "numeric", month: "long" })})` : ""}`)].join("\n") });
  }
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
  const tell = () => show(r, read.length > AT_ONCE ? `Read ${done} of ${read.length} unread conversations` : `Reading ${many(read.length)}`);
  tell();
  const queue = [...parts];
  const work = async () => {
    for (let part = queue.shift(); part; part = queue.shift()) {
      const msgs = part.map(latest);
      try {
        await settle(msgs, 8000);
        const got = await ask<AiDigest>("digest", { style, mails: msgs.map((m) => mailFor(m, 1100)) }, signal);
        model = got.model;
        for (const x of got.data.items) if (part[x.n - 1]) lines.set(part[x.n - 1].id, { tid: part[x.n - 1].id, line: x.line, need: x.need });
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
  add(r, {
    kind: "digest", need: all.filter((x) => x.need), rest: all.filter((x) => !x.need), model, ids: threads.map((t) => t.id), more: letters.length > read.length ? letters.length - read.length : 0,
    bulk: { n: bulk.length, from: [...senders].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n]) => n) }, note: trouble && lines.size < read.length ? `Some could not be read: ${trouble}` : "",
  });
}
export function readDigest(p: Card<"digest">): void {
  const ids = p.ids.filter((id) => thread(id)?.unread);
  if (!ids.length) return;
  const undo = undoable(() => markAllRead(ids));
  ui.set({ toasts: [] });
  put(turnOf(p), { kind: "did", text: `Marked ${many(ids.length)} read.`, undo });
}

/* Writing a mail */

/** Everyone a name could mean. An address means itself. */
function whoIs(name: string): Person[] {
  if (/^\S+@\S+\.\S+$/.test(name)) return [{ name: "", email: name, score: 0 }];
  const words = name.toLowerCase().split(/\s+/).filter(Boolean);
  return people().filter((p) => words.every((w) => `${p.name} ${p.email}`.toLowerCase().split(/[\s@._-]+/).some((x) => x.startsWith(w)))).slice(0, 4);
}
/** The people a step names, or null once it had to ask which of several is meant. */
function named(s: AiStep, r: Run, known: Person[] = []): { name: string; email: string }[] | null {
  const names = s.to.split(/\s*[,;]\s*|\s+and\s+/).filter(Boolean);
  const to = [...known];
  for (const [i, name] of names.slice(known.length).entries()) {
    const found = whoIs(name);
    if (found.length > 1 && found[0].score < found[1].score * 4) {
      const settled = [...to];
      add(r, { kind: "ask", question: `Which ${name}?`, options: found.map((p) => ({ label: p.name ? `${p.name}, ${p.email}` : p.email, run: () => start({ turn: r.turn, work: (x) => writing(s, x, [...settled, p]) }) })) });
      return null;
    }
    if (found[0]) to.push(found[0]);
    else if (names.length > known.length + i) {
      add(r, { kind: "text", text: `I don't know an address for ${name}. Write it out, and I'll start the mail.` });
      return null;
    }
  }
  return to.map(({ name, email }) => ({ name, email }));
}
/** Which conversation to answer or pass on. */
function whichThread(s: AiStep, r: Run): Thread | null {
  const from = (t: Thread, who: string) => `${t.inbound?.from.name} ${t.inbound?.from.email}`.toLowerCase().includes(who.toLowerCase());
  const pool = (s.here ? threadsOf(onScreen()) : s.same ? threadsOf(last) : s.query ? matching(s.query, true) : s.do === "reply" && s.to ? matching("", true).filter((t) => from(t, s.to)) : threadsOf(onScreen())).filter((t) => t.inbound);
  const theirs = s.do === "reply" && s.to ? pool.filter((t) => from(t, s.to)) : pool;
  const all = theirs.length ? theirs : pool;
  // "Reply to Maya" means the last thing Maya wrote. "Reply to them" after a list could be any of them.
  if (all.length === 1 || (all.length && !s.here && (s.to || s.query))) return all[0];
  if (!all.length) add(r, { kind: "text", text: s.to && !s.here ? `There is no mail from ${s.to} to answer. Say "write to ${s.to}" for a new one.` : "Which mail? Open it, or tell me who it is from." });
  else add(r, { kind: "ask", question: "Which one?", options: all.slice(0, 4).map((t) => ({ label: `${t.inbound!.from.name || t.inbound!.from.email}: ${t.last.subject}`.slice(0, 60), run: () => { last = [t.id]; again(r.turn, { ...s, same: true, here: false }); } })) });
  return null;
}

/** The text somebody wrote, apart from the signature below it. */
export function wordsIn(d: Draft): { text: string; sign: string } {
  const at = d.html.search(/<div>(<br>)?<\/div><div class="signature"/);
  return at < 0 ? { text: htmlToPlain(d.html), sign: "" } : { text: htmlToPlain(d.html.slice(0, at)), sign: d.html.slice(at) };
}
/** Something still to be filled in, such as [date]. */
export const gaps = (text: string): string[] => [...new Set(text.match(/\[[^\]\n]{2,60}\]/g) ?? [])];
const soon = (at: string): string => (new Date(at).getTime() > Date.now() + 60_000 ? at : "");

/** Starts a draft without opening it, and puts it on a card. */
async function writing(s: AiStep, r: Run, known: Person[] = []): Promise<void> {
  const answer = s.do === "reply";
  const t = s.do === "write" ? null : whichThread(s, r);
  if (s.do !== "write" && !t) return;
  const to = answer ? [] : named(s, r, known);
  if (!to) return;
  const from = t ? vault().accounts.find((a) => a.id === t.acc) : accountsHere()[0];
  if (!from) return add(r, { kind: "text", text: "Add an email account first." });
  if (answer && !s.say) return add(r, { kind: "ask", question: "What should it say?", options: [{ label: "Yes, that works" }, { label: "No, sorry" }, { label: "Thanks, got it" }].map((o) => ({ ...o, run: () => again(r.turn, { ...s, say: o.label }) })) });
  show(r, "Writing");
  const before = compose.get().active;
  let text = s.do === "forward" ? s.say : "";
  if (s.do !== "forward") await write({ acc: from.id, to: answer ? [t!.inbound!.from] : to, subject: answer ? t!.last.subject : s.subject, ...(t ? { thread: t } : {}), say: s.say, signature: from.signature ?? "" }, r.signal, (all) => { text = all; if (!r.signal.aborted) chat.set({ live: all }); });
  if (r.signal.aborted) return;
  const d = t ? reply(t.id, answer ? (s.value === "all" ? "replyAll" : "reply") : "forward", t.inbound!.id) : newMessage({ accountId: from.id, to, subject: s.subject });
  compose.set({ active: before });
  chat.set({ live: "" });
  if (!d) return add(r, { kind: "text", text: "That did not work. Open the mail and press Reply." });
  // A draft that was started there before keeps its words out of this one.
  patchDraft(d.id, { html: asHtml(text) + wordsIn(d).sign, ...(s.do === "forward" ? { to } : {}) });
  if (t) last = [t.id];
  add(r, { kind: "draft", id: d.id, at: soon(s.at), state: "open" });
}

const cards = (): Part[] => chat.get().turns.flatMap((t) => t.parts);
const openDraft = (): Card<"draft"> | undefined => cards().findLast((p): p is Card<"draft"> => p.kind === "draft" && p.state !== "old" && !!compose.get().drafts[p.id]);
async function editing(s: AiStep, r: Run): Promise<void> {
  const p = openDraft();
  const d = p && compose.get().drafts[p.id];
  if (!p || !d) return add(r, { kind: "text", text: "There is no mail on a card to change. Tell me who to write to, and what to say." });
  const to = s.to ? named({ ...s, do: "write" }, r) : null;
  if (s.to && !to) return;
  let html = d.html;
  if (s.say) {
    show(r, "Changing it");
    const { text, sign } = wordsIn(d);
    let now = "";
    await rewrite(text, s.say, r.signal, (all) => { now = all; if (!r.signal.aborted) chat.set({ live: all }); });
    html = asHtml(now) + sign;
  }
  if (r.signal.aborted) return;
  chat.set({ live: "" });
  patchDraft(d.id, { html, ...(to ? { to } : {}), ...(s.subject ? { subject: s.subject } : {}) });
  change(p, { state: "old" });
  add(r, { kind: "draft", id: d.id, at: soon(s.at) || p.at, state: "open" });
}
export function sendCard(p: Card<"draft">): void {
  const d = compose.get().drafts[p.id];
  // Sending can be taken back, and then the draft is here again.
  if (!d || p.state === "old" || !d.to.length) return;
  const at = soon(p.at);
  change(p, { state: at ? "later" : "sent", who: d.to.map((x) => x.name || x.email).join(", ") });
  if (at) sendLater(d, new Date(at));
  else send(d);
}
export function openCard(p: Card<"draft">): void {
  if (!compose.get().drafts[p.id]) return;
  if (narrow()) closeChat();
  compose.set({ active: p.id });
}

/* Koel itself */

type Place = { id: string; name: string; go: () => void };
const PAGES = { general: "Settings", accounts: "Settings, accounts and signatures", profiles: "Settings, profiles", snippets: "Settings, snippets", automations: "Settings, tags and automations", ai: "Settings, AI help", agents: "Settings, connect an AI agent", security: "Settings, security: password, passkeys, locking" } as const;
const GOABLE = /^(go-.+|account-.+|profile-.+|all-profiles|add-account|new-profile|new-split|shortcuts|updates|refresh|lock|sign-out)$/;
/** Everywhere the assistant can take somebody. The names are the person's own. */
function places(): Place[] {
  const v = vault();
  return [
    ...commands().filter((c) => GOABLE.test(c.id) && (!c.when || c.when())).map((c) => ({ id: c.id, name: titleOf(c).replace(/^(Go|Switch) to /, ""), go: () => runCommand(c.id) })),
    ...Object.entries(PAGES).map(([id, name]) => ({ id: `settings-${id}`, name, go: () => ui.set({ settings: id as keyof typeof PAGES, overlay: null }) })),
    ...v.splits.map((x) => ({ id: `tab-${x.id}`, name: `${x.name} tab`, go: () => ui.set({ view: { kind: "inbox" }, split: x.id, open: null, settings: null, overlay: null }) })),
    ...folderCommands().map((c) => ({ id: c.id, name: titleOf(c).replace(/^Go to /, ""), go: c.run })),
  ].slice(0, 120);
}

type Setting = { keys: (keyof Settings)[]; to: Partial<Settings>; text: string };
const onOff = (v: string): boolean => !/^(off|no|false|ask|0)$/i.test(v.trim());
/** What a setting becomes. Anything else is answered with the page it is on. */
function setting(what: string, value: string): Setting | null {
  const w = what.toLowerCase();
  const v = value.trim().toLowerCase();
  if (/^(look|theme)/.test(w)) { const light = v === "light"; return { keys: ["light"], to: { light }, text: light ? "Koel is light now." : "Koel is dark now." }; }
  if (/spacing|density/.test(w)) { const density = v === "compact" ? "compact" : "comfortable"; return { keys: ["density"], to: { density }, text: density === "compact" ? "The list is compact now." : "The list has more room now." }; }
  if (/^(list|sender|logo)/.test(w)) {
    const style = ROW_STYLES.find((r) => r.name.toLowerCase().replace(/\W+/g, " ") === v.replace("profile", "account").replace(/\W+/g, " "));
    return style ? { keys: ["rows"], to: { rows: style.id }, text: `The list shows "${style.name}" now.` } : null;
  }
  if (/^undo/.test(w)) { const n = [0, 5, 10, 20, 30].reduce((a, b) => (Math.abs(b - Number.parseInt(v, 10)) < Math.abs(a - Number.parseInt(v, 10)) ? b : a), 0); return Number.isNaN(Number.parseInt(v, 10)) ? null : { keys: ["undoSeconds"], to: { undoSeconds: n }, text: n ? `You have ${n} seconds to take back a sent mail.` : "Mail goes out at once now." }; }
  if (/^images/.test(w)) { const images = v === "ask" || !onOff(v) ? "ask" : "load"; return { keys: ["images"], to: { images }, text: images === "load" ? "Images in mail show by themselves now." : "Koel asks before it shows images now." }; }
  if (/^pictures/.test(w)) { const pictures = onOff(v); return { keys: ["pictures"], to: { pictures }, text: pictures ? "Pictures of senders are on." : "Pictures of senders are off." }; }
  if (/^after/.test(w)) { const autoAdvance = v === "list" ? "list" : "next"; return { keys: ["autoAdvance"], to: { autoAdvance }, text: autoAdvance === "next" ? "The next mail opens when you finish one." : "You go back to the list when you finish a mail." }; }
  if (/^check/.test(w)) { const aiAsk = v === "always" || v === "all" ? "all" : "big"; return { keys: ["aiAsk"], to: { aiAsk }, text: aiAsk === "all" ? "I'll ask before I change anything." : "I'll only ask before bigger changes." }; }
  if (/^name/.test(w) && value.trim()) return { keys: ["name"], to: { name: value.trim().slice(0, 60) }, text: `Hi, ${value.trim().slice(0, 60)}.` };
  return null;
}
function setIt(s: AiStep, r: Run): void {
  if (/^signature/i.test(s.what)) return signature(s, r);
  if (/^notif/i.test(s.what)) {
    // The browser has to be asked too, and only answers to a press of the person's own.
    ui.set({ settings: "general", overlay: null });
    return add(r, { kind: "text", text: "Notifications need your browser's OK, so I opened Settings. It's the switch called Tell me about new mail." });
  }
  const to = setting(s.what, s.value);
  if (!to) {
    ui.set({ settings: "general", overlay: null });
    return add(r, { kind: "text", text: "I can't change that one from here, so I opened Settings for you." });
  }
  const before = Object.fromEntries(to.keys.map((k) => [k, vault().settings[k]]));
  const apply = (x: object) => { const run = () => update((v) => void Object.assign(v.settings, x, { t: Date.now() })); if ("light" in x) dissolve(run); else run(); };
  careful(r, `${s.what}: ${s.value}?`, "Change it", false, () => { apply(to.to); return { text: to.text, undo: () => apply(before) }; });
}
function signature(s: AiStep, r: Run): void {
  const here = accountsHere();
  const put_ = (a: Account) => {
    const was = a.signature ?? "";
    const apply = (text: string) => update((v) => { const x = v.accounts.find((y) => y.id === a.id); if (x) Object.assign(x, { signature: text, t: Date.now() }); });
    careful(r, `Change the signature of ${a.email}?`, "Change it", false, () => { apply(s.value); return { text: s.value ? `Your mail from ${a.email} now ends with that signature.` : `${a.email} has no signature now.`, undo: () => apply(was) }; });
  };
  if (here.length === 1) return put_(here[0]);
  add(r, { kind: "ask", question: "For which account?", options: here.slice(0, 6).map((a) => ({ label: a.email, run: () => start({ turn: r.turn, work: async () => put_(a) }) })) });
}

const byName = <T extends { name: string }>(all: T[], name: string): T | undefined => {
  const n = name.trim().toLowerCase();
  return all.find((x) => x.name.toLowerCase() === n) ?? (n ? all.find((x) => x.name.toLowerCase().includes(n) || n.includes(x.name.toLowerCase())) : undefined);
};
function automation(s: AiStep, r: Run): void {
  const a = byName(vault().automations, s.what) ?? (vault().automations.length === 1 ? vault().automations[0] : undefined);
  if (!a) return add(r, vault().automations.length ? { kind: "rules" } : { kind: "text", text: "You have no automations yet." });
  const name = a.name || "The automation";
  if (s.do === "rule-delete") return careful(r, `Delete the automation ${name}?`, "Delete", true, () => ({ text: `${name} is deleted.`, undo: undoable(() => deleteRule(a.id)) }), "Mail it already sorted stays as it is.");
  const on = s.do === "rule-on";
  if (a.on === on) return add(r, { kind: "text", text: `${name} is ${on ? "on" : "off"} already.` });
  const flip = (to: boolean) => void saveRule({ ...a, on: to });
  const run = () => careful(r, `Turn ${on ? "on" : "off"} ${name}?`, on ? "Turn on" : "Turn off", false, () => { flip(on); return { text: `${name} is ${on ? "on" : "off"}.`, undo: () => flip(!on) }; });
  if (on && a.ai) withSorting(run);
  else run();
}

/** Every address that mail came from under this name, shops and robots included. */
function sendersLike(name: string): { name: string; email: string }[] {
  if (/^\S+@\S+\.\S+$/.test(name)) return [{ name: "", email: name.toLowerCase() }];
  const words = name.toLowerCase().split(/\s+/).filter(Boolean);
  const out = new Map<string, { name: string; email: string }>();
  for (const t of allThreads()) {
    const f = t.inbound?.from;
    if (f && !out.has(f.email.toLowerCase()) && words.every((w) => `${f.name} ${f.email}`.toLowerCase().split(/[\s@._+-]+/).some((x) => x.startsWith(w)))) out.set(f.email.toLowerCase(), { name: f.name, email: f.email.toLowerCase() });
  }
  return [...out.values()].slice(0, 20);
}
function sorting(s: AiStep, r: Run): void {
  const tab = placesFor(vault()).map(({ id, name }) => [id, name] as [Category, string]).find(([id, name]) => s.what && (name.toLowerCase().startsWith(s.what.toLowerCase().replace(/\s*tab$/, "").slice(0, 5)) || id === s.what.toLowerCase()));
  const who = s.to ? sendersLike(s.to) : threadsOf(s.here ? onScreen() : s.same ? last : []).flatMap((t) => (t.inbound ? [t.inbound.from] : []));
  if (!who.length) return add(r, { kind: "text", text: s.to ? `I can't find any mail from ${s.to}.` : "Whose mail? Open one, or tell me the name." });
  const all = [...new Map(who.map((w) => [w.email.toLowerCase(), w])).values()];
  const label = all.length === 1 ? all[0].name || all[0].email : s.to || `${all.length} senders`;
  if (!tab) return add(r, { kind: "ask", question: `Where should mail from ${label} go?`, options: placesFor(vault()).map(({ name: what }) => ({ label: what, run: () => again(r.turn, { ...s, what }) })) });
  careful(r, `Always put mail from ${label} in ${tab[1]}?`, "Always", false, () => ({ text: `Mail from ${label} goes to ${tab[1]} from now on.`, ...(all.length > 1 ? { note: `${all.length} addresses` } : {}), undo: undoable(() => all.forEach((w) => sortSender(w.email, tab[0]))) }));
}

function counting(s: AiStep, threads: Thread[], left: number): Part {
  last = threads.map((t) => t.id);
  const n = threads.length;
  const by = new Map<string, number>();
  for (const t of threads) by.set(t.acc, (by.get(t.acc) ?? 0) + 1);
  const plain = s.query.trim() === "is:unread" && !s.about;
  const text = `${n ? `${n}${left ? " or more" : ""}` : plain ? "None" : "None that I can see"}${plain ? " unread" : ""}.`;
  const lines = by.size > 1 ? [...by].sort((a, b) => b[1] - a[1]).map(([acc, x]) => `- ${vault().accounts.find((a) => a.id === acc)?.email}: ${x}`) : [];
  const all = [text, ...lines].join("\n");
  // A bare number says little when it is about somebody or something.
  return n && !plain ? { kind: "mails", text: all, ids: last } : { kind: "text", text: all };
}

/* The conversation */

/** What the planner hears about earlier turns. Only what was asked and done, never what some mail said. */
function history(turn: number): { me: boolean; text: string }[] {
  const { turns } = chat.get();
  const before = turns.slice(0, Math.max(0, turns.findIndex((t) => t.id === turn))).slice(-4);
  return before.flatMap((t) => [...(t.me !== undefined ? [{ me: true, text: t.me }] : []), ...(t.parts.length ? [{ me: false, text: t.parts.map(told).join(" ") }] : [])]);
}
const told = (p: Part): string => {
  switch (p.kind) {
    case "text": return p.error ? "(that failed)" : "(answered)";
    case "mails": return `(showed ${p.ids.length} mails)`;
    case "digest": return `(told the reader what is in ${p.ids.length} mails)`;
    case "ask": return `Asked: ${p.question} ${p.options.map((o) => o.label).join(" / ")}${p.picked ? ` The reader picked: ${p.picked}.` : ""}`;
    case "approve": return `(asked before doing it: ${p.title} ${p.state === "no" ? "The reader said no." : p.state === "yes" ? "The reader said yes." : "Not answered yet."})`;
    case "did": return `(${p.text}${p.undone ? " Then it was undone." : ""})`;
    case "draft": return p.state === "sent" ? "(the mail was sent)" : p.state === "later" ? "(the mail is scheduled)" : p.state === "old" ? "(wrote a mail)" : "(wrote a mail, which waits for the reader to press Send)";
    case "rule": return p.state === "on" ? "(the automation is on)" : p.state === "no" ? "(the reader did not want the automation)" : "(made an automation for the reader to look over)";
    case "rules": return "(listed the automations)";
    case "help": return "(listed everything it can do)";
  }
};

/** What needs no model, so it works without one, and at once. */
const ALL_READ = /^\s*(please\s+|can you\s+|ok(ay)?,?\s+|now\s+|and\s+)*mark\s+(all|everything|every\s?thing|all (of )?(my|the|them)|every (mail|email))(\s+(of\s+)?(my\s+|the\s+)?(unread\s+)?(e-?mails?|mails?|messages?|inbox(es)?))?(\s+in\s+(all|every)\s+(my\s+)?accounts?)?\s+(as\s+)?read(\s+in\s+(all|every)\s+(my\s+)?accounts?)?(\s+please)?\s*[.!]*\s*$/i;
const HELP = /^\s*(help( me)?|(hey|hi|ok|so),?\s+)?\s*(help|what\s+(all\s+|else\s+)?(can|could)\s+(you|u|koel|it|this)\s+(all\s+)?(do|help( me)?( with)?)(\s+(for me|here|in here|exactly|all))?|what\s+(all\s+)?(do|are)\s+(you|u)\s+(do|able to do|capable of)|what are (your|ur|all the) (capabilities|features|abilities)|(show|tell|list|give)(\s+me)?\s+(all\s+|everything\s+|a list of\s+)*(of\s+)?(what\s+|that\s+)?((you|u|koel)\s+can\s+do|(your\s+)?(capabilities|features|abilities|commands)))\s*[?.!]*\s*$/i;
const UNDO = /^\s*(please\s+|ok(ay)?,?\s+|no,?\s+)*(undo(\s+(that|it|this|the last (one|thing)))?|take (that|it) back|put (it|them|that) back)(\s+please)?\s*[.!]*\s*$/i;
const YES = /^\s*(y|yes|yep|yeah|yup|sure|ok|okay|do it|go ahead|go for it|confirm|yes,?\s+(please|do it|go ahead))\s*[.!]*\s*$/i;
const SEND = /^\s*(ok(ay)?,?\s+|yes,?\s+|great,?\s+|perfect,?\s+|looks good,?\s+|now\s+|please\s+)*send\s+(it|this|that|the (mail|email|reply|message))(\s+(now|please))?\s*[.!]*\s*$/i;
const NO = /^\s*(n|no|nope|nah|cancel|stop|don'?t|no,?\s+(thanks|don'?t|cancel|leave it)|leave (it|them)|never\s?mind|forget it)\s*[.!]*\s*$/i;

/** The card that is waiting for an answer, if nothing was asked since. */
function waiting(): Card<"approve"> | Card<"rule"> | Card<"draft"> | undefined {
  for (const p of chat.get().turns.at(-1)?.parts.toReversed() ?? []) {
    if ((p.kind === "approve" || p.kind === "rule") && p.state === "open") return p;
    if (p.kind === "draft" && p.state !== "old" && compose.get().drafts[p.id]) return p;
  }
  return undefined;
}
export const simple = (words: string): boolean => ALL_READ.test(words) || HELP.test(words) || UNDO.test(words) || (!!waiting() && (YES.test(words) || NO.test(words) || SEND.test(words)));

const STEP: AiStep = { do: "read", query: "is:unread", about: "", same: false, here: false, tag: "", at: "", to: "", subject: "", say: "", what: "", value: "", options: [] };

/** An answer to a card, or something else that is the same for everybody. Gives back what to do, or null. */
function shortcut(text: string): ((r: Run) => Promise<void>) | null {
  if (ALL_READ.test(text)) return (r) => act(STEP, r);
  if (HELP.test(text)) return async (r) => add(r, { kind: "help" });
  if (UNDO.test(text)) return async (r) => undoLastPart(r);
  const p = waiting();
  if (!p) return null;
  if (NO.test(text)) return async (r) => {
    if (p.kind === "approve") settleCard(p, false);
    else if (p.kind === "rule") dropRule(p);
    add(r, { kind: "text", text: p.kind === "draft" ? "OK, it stays a draft." : "OK, I left everything as it is." });
  };
  if (p.kind === "draft") return SEND.test(text) || YES.test(text) ? async (r) => {
    const d = compose.get().drafts[p.id];
    const missing = d ? gaps(wordsIn(d).text) : [];
    if (!d || !d.to.length || missing.length) return add(r, { kind: "text", text: missing.length ? `Fill in ${missing.join(" and ")} first.` : "It has nobody to go to yet. Who is it for?" });
    sendCard(p);
    add(r, { kind: "text", text: soon(p.at) ? `It goes out ${fullDate(new Date(p.at).getTime())}.` : "On its way." });
  } : null;
  if (!YES.test(text)) return null;
  return async (r) => (p.kind === "approve" ? settleCard(p, true, r.turn) : startRule(p, () => put(r.turn, { kind: "text", text: "Done, it's on." })));
}
function undoLastPart(r: Run): void {
  const p = cards().findLast((x): x is Card<"did"> => x.kind === "did" && !!x.undo && !x.undone);
  const sent = cards().findLast((x): x is Card<"draft"> => x.kind === "draft" && x.state === "sent");
  if (sent && (!p || cards().indexOf(sent) > cards().indexOf(p)) && undoSend()) {
    change(sent, { state: "open" });
    return add(r, { kind: "text", text: "Took it back. It was not sent." });
  }
  if (!p) return add(r, { kind: "text", text: "There is nothing to undo here." });
  const { text } = p;
  undoPart(p);
  add(r, { kind: "text", text: `Undone: ${text}` });
}

export function say(words: string): void {
  const text = words.trim();
  if (!text) return;
  // Worked out before the question is added, because it may answer the card above it.
  const short = busy ? null : shortcut(text);
  const id = next++;
  chat.set((s) => ({ turns: [...s.turns, { id, me: text, parts: [], ...(busy ? { waiting: true as const } : {}) }] }));
  start({ turn: id, work: short ?? ((r) => plan(text, r)) });
}

async function plan(text: string, r: Run): Promise<void> {
  if (ALL_READ.test(text) || HELP.test(text) || UNDO.test(text)) return shortcut(text)!(r);
  const counts = new Map<string, number>();
  for (const t of unread()) counts.set(t.acc, (counts.get(t.acc) ?? 0) + 1);
  const v = vault();
  const all = places();
  const { data } = await ask<AiPlan>("plan", {
    say: text, before: history(r.turn), style, scope: placeName(), ranges: ranges(), tags: v.tags.map((t) => ({ name: t.name })), here: onScreen().length,
    rules: v.automations.map((a) => ({ name: a.name, on: a.on })), places: all.map(({ id, name }) => ({ id, name })), tabs: placesFor(v).map(({ name }) => ({ name })),
    accounts: accountsHere().map((a) => ({ email: a.email, unread: counts.get(a.id) ?? 0, ...(v.profiles.length > 1 ? { profile: v.profiles.find((p) => p.id === a.profileId)?.name } : {}) })),
  }, r.signal);
  style = data.style;
  if (!data.steps.length) return add(r, { kind: "text", text: "I didn't get that. Say it another way?" });
  await through(data.steps, text, r);
}
/** One step once more, with what was missing. */
const again = (turn: number, s: AiStep): void => start({ turn, work: (r) => through([s], s.say, r) });

async function through(steps: AiStep[], text: string, r: Run): Promise<void> {
  for (const [i, s] of steps.entries()) {
    if (r.signal.aborted) return;
    const had = chat.get().turns.find((t) => t.id === r.turn)?.parts.length ?? 0;
    await take(s, text, r);
    const now = chat.get().turns.find((t) => t.id === r.turn)?.parts.slice(had).at(-1);
    if (now?.kind === "ask") return;
    if (now?.kind === "approve" && now.state === "open") return change(now, { then: { steps: steps.slice(i + 1), text } });
  }
}

async function take(s: AiStep, text: string, r: Run): Promise<void> {
  if (DEEDS[s.do]) return act(s, r);
  switch (s.do) {
    case "ask": return add(r, { kind: "ask", question: s.say, options: s.options.map((label) => ({ label })) });
    case "talk": return add(r, { kind: "text", text: s.say || "All right." });
    case "help": return add(r, { kind: "help" });
    case "undo": return undoLastPart(r);
    case "digest": return digest(s, r);
    case "answer": {
      const only = s.here ? threadsOf(onScreen()) : s.same && last.length ? threadsOf(last) : null;
      if (s.here && !only!.length) return add(r, { kind: "text", text: nothing(s) });
      const got = await answerFrom(s.say || text, new Set(accountsHere().map((a) => a.id)), lastAnswer, r.signal, (step) => show(r, step), { style, only, live: (live) => { if (!r.signal.aborted) chat.set({ live }); } });
      if (r.signal.aborted) return;
      lastAnswer = got.answer;
      chat.set({ live: "" });
      if (got.sources.length) last = [...new Set(got.sources.map((m) => m.tid))];
      // The mail on screen needs no link to itself.
      const link = got.sources.length && !(s.here && last.every((id) => id === ui.get().open));
      return add(r, link ? { kind: "mails", text: got.answer, ids: last, model: got.model, seen: true } : { kind: "text", text: got.answer, model: got.model, seen: true });
    }
    case "show": case "count": {
      const { threads, left } = await pick(s, r, s.do === "show" || /\b(from|after|before|subject|tag):/i.test(s.query));
      if (s.do === "count") return add(r, counting(s, threads, left));
      if (!threads.length) return add(r, { kind: "text", text: nothing(s) });
      last = threads.map((t) => t.id);
      return add(r, { kind: "mails", text: threads.length === 1 ? "Found one." : `Found ${threads.length}.`, ids: last });
    }
    case "who": {
      const found = s.to ? whoIs(s.to) : [];
      const also = found.length ? [] : s.to ? sendersLike(s.to).slice(0, 4) : [];
      const all = found.length ? found : also;
      return add(r, { kind: "text", text: all.length === 1 ? `${all[0].name ? `${all[0].name}: ` : ""}${all[0].email}` : all.length ? all.map((p) => `- ${p.name ? `${p.name}: ` : ""}${p.email}`).join("\n") : `I don't know an address for ${s.to || "that person"}.` });
    }
    case "write": case "reply": case "forward": return writing(s, r);
    case "edit": return editing(s, r);
    case "send": {
      const p = openDraft();
      if (!p) return add(r, { kind: "text", text: "There is no mail waiting to be sent. Tell me who to write to, and what to say." });
      change(p, { state: "old" });
      return add(r, { kind: "draft", id: p.id, at: soon(s.at) || p.at, state: "open" });
    }
    case "sender": return sorting(s, r);
    case "rules": return add(r, vault().automations.length ? { kind: "rules" } : { kind: "text", text: 'You have no automations yet. Say something like "when a receipt arrives, tag it Receipts", and I\'ll make one.' });
    case "rule-on": case "rule-off": case "rule-delete": return automation(s, r);
    case "tag-delete": {
      const t = byName(vault().tags, s.what || s.tag);
      if (!t) return add(r, { kind: "text", text: `There is no tag called ${s.what || s.tag}.` });
      return careful(r, `Delete the tag ${t.name}?`, "Delete", true, () => ({ text: `The tag ${t.name} is deleted.`, undo: undoable(() => deleteTag(t.id)) }), "The mail stays. Automations that only gave this tag are switched off.");
    }
    case "open": {
      const to = places().find((p) => p.id === s.what) ?? byName(places(), s.what);
      if (!to) return add(r, { kind: "text", text: "I can't find that place in Koel." });
      to.go();
      if (narrow()) closeChat();
      return add(r, { kind: "did", text: `Opened ${to.name}.`, undo: null });
    }
    case "set": return setIt(s, r);
    case "snippet": {
      const d = openDraft();
      const body = s.say || (d ? wordsIn(compose.get().drafts[d.id]).text : "");
      if (!body) return add(r, { kind: "text", text: "What should the snippet say?" });
      const id = newId("sn");
      const name = (s.what || body.split(/\s+/).slice(0, 3).join(" ")).slice(0, 40);
      return careful(r, `Save the snippet ${name}?`, "Save", false, () => {
        update((v) => void v.snippets.push({ id, name, body, t: Date.now() }));
        return { text: `Saved as the snippet ${name}.`, note: `Press ${caps("mod+;").join(" ")} while you write to use it.`, undo: () => update((v) => { v.gone[id] = Date.now(); v.snippets = v.snippets.filter((x) => x.id !== id); }) };
      });
    }
    case "rule": {
      show(r, "Putting it together");
      const { data: sketch } = await ask<Sketch>("rule", { say: s.say || text, tags: vault().tags.map((t) => ({ name: t.name })) }, r.signal);
      if (!sketch.acts.length) return add(r, { kind: "ask", question: sketch.unsure || "What should happen with that mail?", options: [{ label: ACTS.tag }, { label: ACTS.done }, { label: ACTS.star }] });
      const { where } = chat.get();
      return add(r, { kind: "rule", rule: ruleFrom(sketch, where ? accountsHere().map((a) => a.id) : []), unsure: sketch.unsure, state: "open" });
    }
  }
}
export function choose(p: Card<"ask">, o: Option): void {
  if (p.picked) return;
  change(p, { picked: o.label });
  if (o.run) return o.run();
  say(o.label);
}

/* A new automation never starts by itself: the card is the question. */

export function startRule(p: Card<"rule">, then?: () => void): void {
  if (p.state !== "open") return;
  const run = () => { change(p, { state: "on" }); saveRule({ ...p.rule, on: true }); then?.(); };
  // Judging every new mail needs a yes of its own, which is given once.
  if (p.rule.ai) withSorting(run);
  else run();
}
export function dropRule(p: Card<"rule">): void {
  if (p.state === "open") change(p, { state: "no" });
}
/** One that is there already, from the list of them. */
export function flipRule(a: Automation, on: boolean): void {
  const run = () => void saveRule({ ...a, on });
  if (on && a.ai) withSorting(run);
  else run();
}
export function editRule(p: Card<"rule"> | Automation): void {
  if ("kind" in p) {
    if (p.state !== "open") return;
    change(p, { state: "edit" });
  }
  building.set({ now: "kind" in p ? p.rule : p });
  ui.set({ settings: "automations", overlay: null, ...(narrow() ? { chat: false } : {}) });
}

/** Open it next to the mail, and ask right away if there is something to ask. */
export function openChat(begin?: string): void {
  ui.set({ chat: true, overlay: null });
  setTimeout(() => document.querySelector<HTMLTextAreaElement>(".chat textarea")?.focus());
  if (begin && aiReady()) say(begin);
}
export const closeChat = (): void => ui.set({ chat: false });

/** Nothing said about someone's mail outlives the open vault. */
session.subscribe(() => {
  if (session.get().status === "open" || (!chat.get().turns.length && !busy)) return;
  newChat();
  chat.set({ where: null });
  closeChat();
});

/** In full width it stands in front of the mail. As soon as something there is opened, it makes room. */
let seen = { ...ui.get(), draft: compose.get().active };
const makeRoom = (): void => {
  const s = ui.get();
  const draft = compose.get().active;
  const moved = s.view !== seen.view || s.split !== seen.split || s.profileId !== seen.profileId || s.accountId !== seen.accountId || (s.open && s.open !== seen.open) || (s.settings && s.settings !== seen.settings) || (draft && draft !== seen.draft);
  seen = { ...s, draft };
  if (moved && s.chatWide) ui.set({ chatWide: false });
};
ui.subscribe(makeRoom);
compose.subscribe(makeRoom);
