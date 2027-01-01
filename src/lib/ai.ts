import { AI_SOURCES, type AiProvider } from "../../shared/ai.ts";
import type { AiAnswer, AiFind, AiJob, AiLine, AiSummary, Body } from "../../shared/types.ts";
import { api, ApiError } from "./api.ts";
import { allThreads, bodyNow, type Msg, type Thread, wroteIt } from "./mailbox.ts";
import { htmlToPlain } from "./outbox.ts";
import { compile, haystack } from "./search.ts";
import { session, vault, update } from "./session.ts";
import { createStore } from "./store.ts";
import { ensureBodies, searchServers } from "./sync.ts";
import { toast, ui } from "./ui.ts";

/**
 * AI help. It sends just the messages a question needs, and what comes back is shown as plain text.
 * Nothing here sends, moves or deletes mail: that is up to chat.ts and automate.ts, which have rules of their own.
 */

const settings = () => session.get().vault.settings;
/** Somebody who wants nothing to do with AI. Every trace of it is gone then, except the switch that brings it back. */
export const aiOff = (): boolean => settings().ai === "off";
export function useAi(on: boolean): void {
  const s = settings();
  // Whoever agreed to it before does not have to again.
  update((v) => Object.assign(v.settings, { ai: on ? (s.aiOk ? "on" : "ask") : "off", t: Date.now() }));
  if (!on) ui.set({ chat: false, chatWide: false, ...(ui.get().settings === "ai" || ui.get().settings === "agents" ? { settings: "general" as const } : {}) });
}
export const aiShown = (): boolean => (settings().ai ?? "ask") !== "off" && !session.get().demo;
export const aiHasKey = (): boolean => !!settings().aiKey || !!api.config?.ai;
/** Who would read the mail, and whether they may learn from it. */
export function aiWho(): { by: AiProvider; own: boolean; trains: boolean } {
  const s = settings();
  const shared = api.config?.ai;
  if (s.aiKey) return { by: s.aiProvider ?? "google", own: true, trains: false };
  return shared && typeof shared === "object" ? { ...shared, own: false } : { by: "google", own: false, trains: true };
}

/** The yes was given for one company. When the server moves to another, the question comes back. */
export const aiAgreed = (): boolean => settings().ai === "on" && (!!settings().aiKey || (settings().aiOk ?? "google") === aiWho().by);
export const aiReady = (): boolean => aiShown() && aiHasKey() && aiAgreed();

/** Runs now, or after the person has read what gets sent and said yes. */
export function withAi(run: () => void): void {
  if (aiReady()) return run();
  if (aiOff()) return void toast("This needs AI, which you turned off in Settings.");
  ui.set({ overlay: { kind: "ai-consent", run } });
}

type Done<T> = { model: string; data: T };

export async function ask<T = string>(job: AiJob, data: object, signal: AbortSignal, onText?: (all: string, model: string) => void): Promise<Done<T>> {
  const { aiKey: key, aiProvider: provider, aiModel } = settings();
  const me = vault().accounts.find((a) => a.name)?.name ?? "";
  const res = await api.ai(job, { me, today: dayName(new Date()), language: tongue(), ...data, ...(key ? { key, provider: provider ?? "google", model: aiModel || undefined } : {}) }, !!key, signal);
  let model = "";
  let all = "";
  let kept = "";
  for await (const piece of res.body!.pipeThrough(new TextDecoderStream()) as unknown as AsyncIterable<string>) {
    kept += piece;
    const lines = kept.split("\n");
    kept = lines.pop()!;
    for (const l of lines) {
      const x = JSON.parse(l) as AiLine;
      if ("error" in x) throw new ApiError(x.error, 502);
      if ("model" in x) model = x.model;
      else if ("text" in x) onText?.((all += x.text), model);
      else if ("data" in x) return { model, data: x.data as T };
      else return { model, data: all as T };
    }
  }
  throw new ApiError("The connection ended early. Try again.", 0);
}

/* What the model is told */

const dayName = (d: Date): string => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d);
const stamp = (t: number): string => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(t));
const iso = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const tongue = (): string => {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(navigator.language.split("-")[0]) ?? "English";
  } catch {
    return "English";
  }
};
const name = (a: { name: string; email: string }): string => (a.name ? `${a.name} <${a.email}>` : a.email);

const QUOTES = ".gmail_quote, .koel_quote, .yahoo_quoted, blockquote[type=cite], #appendonsend ~ *, #divRplyFwdMsg, .moz-cite-prefix, .protonmail_quote";
/** What one message says, without the older messages copied underneath. */
export function plainOf(body: Body | undefined, quoted = false): string {
  if (!body) return "";
  if (body.html) {
    if (quoted) return htmlToPlain(body.html);
    const doc = new DOMParser().parseFromString(body.html, "text/html");
    doc.querySelectorAll(QUOTES).forEach((x) => x.remove());
    return htmlToPlain(doc.body.innerHTML);
  }
  const lines = (body.text ?? "").split("\n");
  const at = quoted ? -1 : lines.findIndex((l, n) => /^On .{10,120}wrote:$/.test(l.trim()) || /^-{2,}\s*(Original|Forwarded) message/i.test(l.trim()) || (n > 0 && l.startsWith(">") && lines.slice(n).every((x) => !x.trim() || x.startsWith(">"))));
  return (at < 0 ? lines : lines.slice(0, at)).join("\n").trim();
}

export const mailFor = (m: Msg, max: number, quoted = false) => ({
  from: wroteIt(m) ? `${m.from.name || m.from.email} (the reader)` : name(m.from), to: m.to.slice(0, 4).map(name).join(", "), date: stamp(m.date), subject: m.subject,
  text: (plainOf(bodyNow(m.id), quoted) || m.snippet).slice(0, max),
});

/** Wait for the messages, but not for ever: a slow mail server must not hold up an answer. */
export const settle = (msgs: Msg[], ms: number): Promise<unknown> => Promise.race([ensureBodies(msgs).catch(() => {}), new Promise((r) => setTimeout(r, ms))]);

/** The newest messages of a conversation that fit, oldest first. */
function newest(msgs: Msg[], budget: number, each: number) {
  const out: ReturnType<typeof mailFor>[] = [];
  for (const m of [...msgs].reverse()) {
    // Only the oldest message can hold history that is not here already.
    const x = mailFor(m, Math.min(each, budget), m === msgs[0] && msgs.length < 3);
    budget -= x.text.length + 150;
    out.unshift(x);
    if (budget < 300 || out.length >= 40) break;
  }
  return out;
}

/* In short */

export type Summary = { state: "busy" } | { state: "failed"; error: string } | ({ state: "ready"; model: string } & AiSummary);
export const summaries = createStore<{ by: Record<string, Summary | undefined> }>({ by: {} });
/** A conversation that grows gets a new summary, not an outdated one. */
export const summaryKey = (t: Thread): string => `${t.id}|${t.msgs.findLast((m) => !m.draft)?.id ?? ""}`;
const put = (key: string, s: Summary | undefined) => summaries.set((x) => ({ by: { ...x.by, [key]: s } }));

export async function sumUp(t: Thread, signal: AbortSignal): Promise<Done<AiSummary>> {
  const msgs = t.msgs.filter((m) => !m.draft);
  await settle(msgs, 12_000);
  return ask<AiSummary>("summary", { mails: newest(msgs, 48_000, 8000) }, signal);
}
export async function summarize(t: Thread): Promise<void> {
  const key = summaryKey(t);
  if (summaries.get().by[key]?.state === "busy") return;
  put(key, { state: "busy" });
  try {
    const { model, data } = await sumUp(t, AbortSignal.timeout(65_000));
    put(key, { state: "ready", model, ...data });
  } catch (err) {
    put(key, { state: "failed", error: said(err) });
  }
}
export const closeSummary = (t: Thread): void => put(summaryKey(t), undefined);
export const said = (err: unknown): string => ((err as Error).name === "TimeoutError" ? `${AI_SOURCES[aiWho().by].name} took too long. Try again.` : (err as Error).message);

/* Writing */

/** A few of the person's own recent mails, so a draft sounds like them. Best are ones to the same people. */
async function samples(acc: string, to: string[]): Promise<{ text: string }[]> {
  const mine: Msg[] = [];
  for (const t of allThreads()) if (t.acc === acc) for (const m of t.msgs) if (!m.draft && wroteIt(m) && m.to.length) mine.push(m);
  const near = new Set(to.map((x) => x.toLowerCase()));
  const same = (m: Msg) => (m.to.some((a) => near.has(a.email.toLowerCase())) ? 1 : 0);
  const pick = mine.sort((a, b) => same(b) - same(a) || b.date - a.date).slice(0, 5);
  await settle(pick, 1500);
  return pick.map((m) => ({ text: plainOf(bodyNow(m.id)).slice(0, 700) })).filter((x) => x.text.length > 20).slice(0, 3);
}

export type Writing = { acc: string; to: { name: string; email: string }[]; subject: string; thread?: Thread; say: string; signature: string };
export async function write(w: Writing, signal: AbortSignal, onText: (all: string) => void): Promise<string> {
  const msgs = w.thread?.msgs.filter((m) => !m.draft) ?? [];
  const [own] = await Promise.all([samples(w.acc, w.to.map((a) => a.email)), settle(msgs.slice(-4), 6000)]);
  const { model } = await ask("write", { me: vault().accounts.find((a) => a.id === w.acc)?.name ?? "", say: w.say, subject: w.subject, signature: w.signature, to: w.to.map(name).join(", "), samples: own, mails: newest(msgs.slice(-6), 16_000, 6000) }, signal, onText);
  return model;
}
export const rewrite = async (text: string, how: string, signal: AbortSignal, onText: (all: string) => void): Promise<string> => (await ask("rewrite", { text, how }, signal, onText)).model;

/* Questions about the whole inbox */

const STOP = new Set(
  "a about after all am an and any anything are as at be been before but by can could did do does done for from get give go got had has have he her his how i if in into is it its just last let like mail mails email emails me message messages my need needs new next no not of on or our out over please say said says send sent she should show so some tell than that the their them then there they this to today told tomorrow up us was we week were what when where which who why will with would yesterday you your month year ever still inbox find know much many".split(" "),
);
const wordsOf = (q: string): string[] => [...new Set(q.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}@.+-]*[\p{L}\p{N}]/gu) ?? [])].filter((w) => !STOP.has(w)).map((w) => (w.length > 4 ? w.replace(/(ies|es|s)$/, "") : w));
/** Questions about what is going on now, which no keyword finds. */
const LATELY = /\b(needs?|waiting|due|miss(ed)?|catch|today|this (week|morning)|unread|urgent|important|deadlines?|overdue|answer|reply|replies|to-?do|new)\b/i;

const reachable = (t: Thread, accs: Set<string>): boolean => accs.has(t.acc) && !t.roles.has("junk") && !t.roles.has("trash");

function rank(q: string, accs: Set<string>, max: number): Msg[] {
  const words = wordsOf(q);
  if (!words.length) return [];
  const hits: { m: Msg; has: boolean[] }[] = [];
  const seen = words.map(() => 0);
  for (const t of allThreads()) {
    if (!reachable(t, accs)) continue;
    for (const m of t.msgs) {
      if (m.draft) continue;
      const hay = haystack(m);
      const has = words.map((w) => hay.includes(w));
      if (!has.includes(true)) continue;
      has.forEach((x, i) => x && seen[i]++);
      hits.push({ m, has });
    }
  }
  // A word that is in every mail says little. A rare one says a lot.
  const worth = seen.map((n) => (n ? Math.log(1 + hits.length / n) + 0.4 : 0));
  const now = Date.now();
  return hits
    .map(({ m, has }) => ({ m, n: has.reduce((n, x, i) => n + (x ? worth[i] * (m.from.name.toLowerCase().includes(words[i]) ? 1.6 : m.subject.toLowerCase().includes(words[i]) ? 1.3 : 1) : 0), 0) + 0.5 * Math.exp(-(now - m.date) / (90 * 86_400_000)) }))
    .sort((a, b) => b.n - a.n)
    .slice(0, max)
    .map((x) => x.m);
}

/** The last word in each recent conversation, whoever had it: what is answered shows as answered. */
function lately(accs: Set<string>, max: number): Msg[] {
  const from = Date.now() - 21 * 86_400_000;
  const out: Msg[] = [];
  for (const t of allThreads()) if (reachable(t, accs) && t.roles.has("inbox") && t.cat !== "news" && t.cat !== "promo" && t.date > from) out.push(t.msgs.findLast((m) => !m.draft) ?? t.last);
  return out.sort((a, b) => b.date - a.date).slice(0, max);
}

export function ranges(now = new Date()): string {
  const at = (y: number, m: number, d: number) => iso(new Date(y, m, d));
  const [y, m, d, w] = [now.getFullYear(), now.getMonth(), now.getDate(), (now.getDay() + 6) % 7];
  return `In numbers that is ${iso(now)}. This week began ${at(y, m, d - w)}, last week began ${at(y, m, d - w - 7)}, this month began ${at(y, m, 1)}, last month began ${at(y, m - 1, 1)}, this year began ${at(y, 0, 1)}. A week ago was ${at(y, m, d - 7)}, 30 days ago was ${at(y, m, d - 30)}, a year ago was ${at(y - 1, m, d)}.`;
}

export type Found = { answer: string; sources: Msg[]; model?: string };

type How = { style?: string; /** Just these conversations, and nothing else. */ only?: Thread[] | null; /** The answer as far as it is written. */ live?: (text: string) => void };
/** Answers a question from the mail in these accounts. `show` says what it is doing. */
export async function answerFrom(question: string, accs: Set<string>, before: string, signal: AbortSignal, show: (step: string) => void, { style = "", only = null, live }: How = {}): Promise<Found> {
  show("Looking through your mail");
  const read = async (msgs: Msg[]) => {
    show(msgs.length === 1 ? "Reading 1 message" : `Reading ${msgs.length} messages`);
    await settle(msgs, 6000);
    const each = msgs.length > 14 ? 1800 : 4000;
    const r = await ask<AiAnswer>("answer", { question, before, style, mails: msgs.map((m) => mailFor(m, each)) }, signal, live);
    return { ...r, sources: r.data.sources.map((n) => msgs[n - 1]).filter(Boolean) };
  };
  if (only) {
    const msgs = only.slice(0, 12).flatMap((t) => t.msgs.filter((m) => !m.draft).slice(only.length > 1 ? -2 : -20)).slice(0, 24);
    const got = await read(msgs);
    return { answer: got.data.answer, model: got.model, sources: [...new Set(got.sources)] };
  }
  const recent = LATELY.test(question) || !wordsOf(question).length;
  const first = [...new Set([...rank(question, accs, recent ? 8 : 14), ...(recent ? lately(accs, 22) : [])])];
  let got = first.length ? await read(first) : null;
  if (!got?.sources.length) {
    // Nothing close by. Let the model choose better words, and look on the mail servers as well.
    show("Looking further back");
    const { data: f } = await ask<AiFind>("find", { question, ranges: ranges() }, signal);
    const about = `${f.from ? ` from:${f.from.split(/\s+/)[0]}` : ""}${f.after ? ` after:${f.after}` : ""}${f.before ? ` before:${f.before}` : ""}`;
    const queries = (f.words.length ? f.words : [""]).slice(0, 4).map((w) => (w + about).trim()).filter(Boolean);
    const found = new Set<Msg>();
    await Promise.race([Promise.all(queries.slice(0, 3).map((q) => searchServers(q, signal))), new Promise((r) => setTimeout(r, 7000))]);
    for (const q of queries) {
      const fits = compile(q);
      for (const t of allThreads()) if (reachable(t, accs) && fits(t)) for (const m of t.msgs) if (!m.draft) found.add(m);
    }
    const extra = [...found].filter((m) => !first.includes(m)).sort((a, b) => b.date - a.date).slice(0, 16);
    if (extra.length) got = await read(extra);
  }
  return { answer: got?.data.answer ?? "I could not find any mail about that.", model: got?.model, sources: [...new Set(got?.sources ?? [])] };
}

/** Nothing said about someone's mail outlives the open vault. */
session.subscribe(() => {
  if (session.get().status === "open") return;
  if (Object.keys(summaries.get().by).length) summaries.set({ by: {} });
});

