import { type Facts, passes, type Sketch } from "../../shared/automations.ts";
import { type Account, type AiSorted, type Automation, type Category, type LookColor, LOOK_COLORS, newId, type Tag } from "../../shared/types.ts";
import { remember, silently } from "./actions.ts";
import { aiReady, ask, plainOf, settle, withAi, write } from "./ai.ts";
import { ApiError } from "./api.ts";
import { allThreads, bodyNow, folderByRole, isKnown, message, type Msg, refreshRules, thread, type Thread, wroteIt } from "./mailbox.ts";
import { jot, type Jot, noted } from "./noted.ts";
import { draftReply } from "./outbox.ts";
import { commit, pull, session, update, vault } from "./session.ts";
import { createStore } from "./store.ts";
import { placesFor } from "./tabs.ts";
import { ui } from "./ui.ts";

/**
 * Sorting, tagging and automations for new mail. Fixed conditions are checked here, at once and for free. What only a
 * model can judge goes out in small batches, if the person said yes to that. Nothing here ever sends a mail.
 */

const me = newId("dev");
const BATCH = 20;
/** Mail older than this was not "new" when Koel was opened. */
const FRESH = 3 * 86_400_000;

export const factsOf = (m: Msg, t = thread(m.tid)): Facts => ({ from: m.from, to: m.to, cc: m.cc, subject: m.subject, snippet: m.snippet, files: m.files, unsub: m.unsub, known: isKnown(m.from.email), cat: t?.cat ?? m.cat });
const at = (a: Automation, m: Msg): boolean => !a.accounts.length || a.accounts.includes(m.acc);

/** AI may look at new mail by itself. */
export const aiSorts = (): boolean => aiReady() && !!vault().settings.aiSort;
/** Runs now, or after the person has read what sorting by itself means and said yes. */
export function withSorting(run: () => void): void {
  if (aiSorts()) return run();
  withAi(() => (vault().settings.aiSort ? run() : ui.set({ overlay: { kind: "ai-sort", run } })));
}
export const sortState = createStore<{ busy: boolean; note: string }>({ busy: false, note: "" });

/* What to ask the model */

type Label = { name: string; what: string; yes?: string[]; no?: string[]; tag?: Tag; rule?: Automation };
const tagLabel = (tag: Tag): Label => ({ name: tag.name, what: tag.what ?? "", yes: tag.yes, no: tag.no, tag });
const ruleLabel = (rule: Automation): Label => ({ name: rule.name || "Rule", what: `The mail is ${rule.ai}`, rule });

const asMail = (m: Msg) => ({
  from: m.from.name ? `${m.from.name} <${m.from.email}>` : m.from.email, to: m.to.slice(0, 3).map((a) => a.email).join(", "), subject: m.subject, date: new Date(m.date).toDateString(),
  text: `${isKnown(m.from.email) ? "[The reader has written to this person before] " : ""}${(plainOf(bodyNow(m.id)) || m.snippet).slice(0, 700)}`,
});
export type Verdict = { labels: number[]; tab: Category | ""; why: string };

/** Ask about some messages at once. What comes back is in the same order; a message the model skipped has no verdict. */
export async function judge(msgs: Msg[], labels: Pick<Label, "name" | "what" | "yes" | "no">[], tabs: boolean, signal = AbortSignal.timeout(70_000)): Promise<(Verdict | undefined)[]> {
  const out: (Verdict | undefined)[] = msgs.map(() => undefined);
  for (let i = 0; i < msgs.length; i += BATCH) {
    const part = msgs.slice(i, i + BATCH);
    await settle(part, 5000);
    const { data } = await ask<AiSorted>("sort", { mails: part.map(asMail), labels: labels.map(({ name, what, yes, no }) => ({ name, what, yes, no })), tabs: tabs && placesFor(vault()).map((t) => t.id) }, signal);
    for (const v of data.mails) out[i + v.n - 1] = v;
  }
  return out;
}

/* Doing it */

type Hit = { rule: Automation; m: Msg; byAi: boolean };

function perform(hits: Hit[]): void {
  const jots: Jot[] = [];
  let tabs = false;
  const quiet = { read: new Set<string>(), star: new Set<string>(), done: new Set<string>(), trash: new Set<string>() };
  const later: { id: string; hours: number }[] = [];
  const drafts: { rule: Automation; m: Msg; say: string }[] = [];
  for (const { rule, m, byAi } of hits) {
    const j: Jot = { m, ran: rule.id, add: [] };
    for (const a of rule.acts) {
      switch (a.do) {
        case "tag": if (vault().tags.some((x) => x.id === a.tag)) j.add!.push(a.tag); break;
        case "tab": j.tab = a.tab; tabs = true; break;
        case "read": case "star": quiet[a.do].add(m.tid); break;
        // A model can be wrong. It never hides mail from somebody this person writes to.
        case "done": if (!(byAi && isKnown(m.from.email)) && !thread(m.tid)?.starred) quiet.done.add(m.tid); break;
        case "trash": if (!byAi) quiet.trash.add(m.tid); break;
        case "remind": later.push({ id: m.tid, hours: a.hours }); break;
        case "draft": drafts.push({ rule, m, say: a.say }); break;
      }
    }
    jots.push(j);
  }
  jot(jots);
  if (tabs) refreshRules();
  silently.read([...quiet.read]);
  silently.star([...quiet.star]);
  silently.done([...quiet.done]);
  silently.trash([...quiet.trash]);
  for (const x of later) silently.remind([x.id], new Date(Date.now() + x.hours * 3600_000));
  for (const d of drafts) void draft(d.m, d.say);
}

/** One device writes the draft: the one whose claim is saved first. */
async function draft(m: Msg, say: string): Promise<void> {
  const t = thread(m.tid);
  if (!t || noted(m)?.d || !aiReady() || t.msgs.some((x) => x.draft || (wroteIt(x) && x.date > m.date))) return;
  try {
    await commit((v) => { const n = v.noted.find((x) => x.id === noted(m)?.id); if (n) Object.assign(n, { d: me, t: Date.now() }); });
    if (noted(m)?.d !== me) return;
    let text = "";
    await write({ acc: m.acc, to: [m.from], subject: m.subject, thread: t, say, signature: "" }, AbortSignal.timeout(70_000), (all) => { text = all; });
    if (text.trim()) await draftReply(m.tid, text.trim());
  } catch {
    // The mail itself is there as always. Only the head start is missing.
  }
}

/* New mail */

const waiting = new Map<string, Msg>();
let timer: ReturnType<typeof setTimeout> | undefined;
let resting = 0;

const concerns = (m: Msg): boolean => !m.draft && !wroteIt(m) && Date.now() - m.date < FRESH && m.at[folderByRole(m.acc, "inbox")?.path ?? "INBOX"] !== undefined;
const live = (): Automation[] => vault().automations.filter((a) => a.on);

/** Called with everything that just came into an inbox. Fixed rules run before anything is shown or announced. */
export function arrived(_: Account, fresh: Msg[]): void {
  const msgs = fresh.filter(concerns);
  if (!msgs.length) return;
  const hits: Hit[] = [];
  for (const rule of live()) if (!rule.ai) for (const m of msgs) if (at(rule, m) && !noted(m)?.r?.includes(rule.id) && passes(rule, factsOf(m))) hits.push({ rule, m, byAi: false });
  if (hits.length) perform(hits);
  if (!aiSorts()) return;
  for (const m of msgs) waiting.set(m.id, m);
  clearTimeout(timer);
  // Two devices often see the same mail. The one somebody is using goes first, and the other finds it done.
  timer = setTimeout(() => void look(), document.hasFocus() ? 1500 : 15_000);
}

async function look(): Promise<void> {
  if (sortState.get().busy || session.get().status !== "open" || Date.now() < resting) return;
  sortState.set({ busy: true });
  try {
    await pull().catch(() => {});
    const msgs = [...waiting.values()].filter((m) => message(m.id) === m && concerns(m) && !noted(m)?.s);
    waiting.clear();
    if (!msgs.length || !aiSorts()) return;
    await sortNow(msgs);
    sortState.set({ note: "" });
  } catch (err) {
    // Out of budget for today, or the model is down. Waiting is better than knocking again with each new mail.
    resting = Date.now() + (err instanceof ApiError && err.code === "limit" ? 3600_000 : 60_000);
    sortState.set({ note: (err as Error).message });
  } finally {
    sortState.set({ busy: false });
    if (waiting.size) timer = setTimeout(() => void look(), 2000);
  }
}

async function sortNow(msgs: Msg[]): Promise<void> {
  const tabs = !!vault().settings.aiTabs;
  const labels = [...vault().tags.filter((t) => t.auto && t.what).map(tagLabel), ...live().filter((a) => a.ai && msgs.some((m) => at(a, m) && passes(a, factsOf(m)))).map(ruleLabel)];
  if (!labels.length && !tabs) return;
  const said = await judge(msgs, labels, tabs);
  const jots: Jot[] = [];
  const hits: Hit[] = [];
  msgs.forEach((m, i) => {
    const v = said[i];
    if (!v) return;
    const got = v.labels.map((n) => labels[n - 1]).filter(Boolean);
    // Sign-in codes and the like stay where they are seen, whatever a model thinks of them.
    const tab = tabs && v.tab && !(m.cat === "important" && v.tab !== "important" && /\b(code|otp|verify|password)\b/i.test(m.subject)) ? v.tab : undefined;
    jots.push({ m, seen: true, add: got.flatMap((l) => (l.tag ? [l.tag.id] : [])), ...(tab ? { tab } : {}) });
    for (const l of got) if (l.rule && at(l.rule, m) && passes(l.rule, factsOf(m)) && !noted(m)?.r?.includes(l.rule.id)) hits.push({ rule: l.rule, m, byAi: true });
  });
  jot(jots);
  if (tabs) refreshRules();
  if (hits.length) perform(hits);
}

/* Trying a rule on mail that is here already */

export type Match = { t: Thread; m: Msg; why: string };
const inboxNow = (most: number, test: (t: Thread) => boolean = () => true): { t: Thread; m: Msg }[] =>
  [...allThreads()].filter((t) => t.roles.has("inbox") && t.inbound && test(t)).sort((a, b) => b.date - a.date).slice(0, most).map((t) => ({ t, m: t.inbound! }));

/** What the fixed conditions catch. Instant, so the builder shows it while somebody types. */
export const wouldPass = (a: Pick<Automation, "tests" | "any" | "accounts">, most = 300): { t: Thread; m: Msg }[] => inboxNow(most, (t) => (!a.accounts.length || a.accounts.includes(t.acc)) && passes(a, factsOf(t.inbound!, t)));

/** Nothing is changed: this only says what would have been picked, and why. */
export async function tryOut(a: Pick<Automation, "name" | "tests" | "any" | "accounts" | "ai">, most = 40): Promise<{ looked: number; hits: Match[] }> {
  const pool = wouldPass(a, 300).slice(0, a.ai ? most : 300);
  if (!a.ai) return { looked: pool.length, hits: pool.map((x) => ({ ...x, why: "" })) };
  const said = await judge(pool.map((x) => x.m), [{ name: a.name || "Rule", what: `The mail is ${a.ai}` }], false);
  return { looked: pool.length, hits: pool.flatMap((x, i) => (said[i]?.labels.length ? [{ ...x, why: said[i]!.why }] : [])) };
}
/** Do it now to mail somebody has just looked over. Being asked for, it may be undone but not second-guessed. */
export const runOn = (rule: Automation, hits: Match[]): void => perform(hits.map(({ m }) => ({ rule, m, byAi: false })));

/** Tag the mail that is here already. Returns how many conversations got something. */
export async function tagOld(most = 100, tell: (done: number, all: number) => void = () => {}): Promise<number> {
  const labels = vault().tags.filter((t) => t.auto && t.what).map(tagLabel);
  const pool = inboxNow(most, (t) => !noted(t.inbound!)?.s).map((x) => x.m);
  const tagged = new Set<string>();
  for (let i = 0; i < pool.length; i += BATCH) {
    const part = pool.slice(i, i + BATCH);
    const said = await judge(part, labels, false);
    jot(part.flatMap((m, n) => {
      const v = said[n];
      if (!v) return [];
      const add = v.labels.map((x) => labels[x - 1]?.tag?.id).filter((x): x is string => !!x);
      if (add.length) tagged.add(m.tid);
      return [{ m, seen: true, add }];
    }));
    tell(Math.min(i + BATCH, pool.length), pool.length);
  }
  return tagged.size;
}

/* Tags by hand */

const sample = (m: Msg): string => `${m.from.name || m.from.email}: ${m.subject}`.slice(0, 110);

/** Put a tag on, or take it off. AI learns from both when the tag is one it gives out. */
export function setTag(ids: string[], tagId: string, on: boolean, note = true): void {
  const tag = vault().tags.find((x) => x.id === tagId);
  if (!tag) return;
  const changed = ids.map((id) => thread(id)).filter((t): t is Thread => !!t && t.msgs.some((m) => noted(m)?.g?.includes(tagId)) !== on);
  if (!changed.length) return;
  const had = changed.flatMap((t) => (on ? [t.inbound ?? t.last] : t.msgs.filter((m) => noted(m)?.g?.includes(tagId))));
  const lesson = tag.auto && tag.what && changed.length < 6 ? changed.map((t) => sample(t.inbound ?? t.last)) : [];
  const learn = (right: boolean) => lesson.length && update((v) => {
    const x = v.tags.find((y) => y.id === tagId);
    if (!x) return;
    const without = (xs: string[] = []) => xs.filter((y) => !lesson.includes(y));
    const [yes, no] = [without(x.yes), without(x.no)];
    if (right) (on ? yes : no).push(...lesson);
    Object.assign(x, { yes: yes.slice(-6), no: no.slice(-6), t: Date.now() });
  });
  jot(had.map((m) => ({ m, ...(on ? { add: [tagId] } : { drop: [tagId] }) })));
  learn(true);
  if (note) remember(`${changed.length === 1 ? "" : `${changed.length} conversations: `}${tag.name} ${on ? "added" : "removed"}${lesson.length ? ". AI will remember that." : ""}`, () => {
    jot(had.map((m) => ({ m, ...(on ? { drop: [tagId] } : { add: [tagId] }) })));
    learn(false);
  });
}

const COLORS = Object.keys(LOOK_COLORS) as LookColor[];
/** The tag with this name, made if there is none. */
export function tagNamed(name: string, seed: Partial<Tag> = {}): Tag {
  const clean = name.trim().slice(0, 30);
  const have = vault().tags.find((t) => t.name.toLowerCase() === clean.toLowerCase());
  if (have) return have;
  const used = new Set(vault().tags.map((t) => t.color));
  // The color that was suggested, unless another tag has it and there is a free one.
  const free = COLORS.find((c) => !used.has(c));
  const color = (seed.color && !used.has(seed.color) ? seed.color : free) ?? seed.color ?? COLORS[vault().tags.length % COLORS.length];
  const tag: Tag = { id: newId("g"), name: clean, order: vault().tags.length, t: Date.now(), ...seed, color };
  update((v) => { v.tags.push(tag); });
  return tag;
}
export function deleteTag(id: string): void {
  const kept = structuredClone(vault().tags.find((t) => t.id === id));
  if (!kept) return;
  // Automations that only gave this tag have nothing left to do, so they are switched off, not left to fail quietly.
  const only = new Set(vault().automations.filter((a) => a.on && a.acts.every((x) => x.do === "tag" && x.tag === id)).map((a) => a.id));
  const flip = (on: boolean) => update((v) => {
    if (on) { delete v.gone[id]; v.tags.push({ ...kept, t: Date.now() }); v.tags.sort((a, b) => a.order - b.order); }
    else { v.gone[id] = Date.now(); v.tags = v.tags.filter((t) => t.id !== id); }
    for (const a of v.automations) if (only.has(a.id)) Object.assign(a, { on, t: Date.now() });
  });
  flip(false);
  remember(`${kept.name} is deleted. The mail stays.`, () => flip(true));
}

/* Making and changing automations */

/** The one being written or changed in Settings. */
export const building = createStore<{ now: Automation | null }>({ now: null });
/** A tag that is only made once the automation is saved. */
const NEW = "new:";
export const newTag = (name: string): string => NEW + name;
export const newTagName = (id: string): string | null => (id.startsWith(NEW) ? id.slice(NEW.length) : null);
export const tagsFor = (a: Automation): Tag[] => [...vault().tags, ...a.acts.flatMap((x) => (x.do === "tag" && newTagName(x.tag) !== null ? [{ id: x.tag, name: newTagName(x.tag) || "a new tag", order: 0, t: 0 }] : []))];

export const blankRule = (): Automation => ({ id: newId("au"), name: "", on: true, accounts: [], tests: [], acts: [], order: vault().automations.length, t: 0 });
export function ruleFrom(s: Sketch, accounts: string[] = []): Automation {
  return {
    ...blankRule(), name: s.name, accounts, tests: s.tests, ...(s.any ? { any: true as const } : {}), ...(s.ai ? { ai: s.ai } : {}),
    acts: s.acts.map((x) => (x.do === "tag" ? { do: "tag", tag: vault().tags.find((t) => t.name.toLowerCase() === x.name.toLowerCase())?.id ?? newTag(x.name) } : x)),
  };
}
export function saveRule(a: Automation): Automation {
  const acts = a.acts.map((x) => { const name = x.do === "tag" ? newTagName(x.tag) : null; return name === null ? x : { do: "tag" as const, tag: tagNamed(name || "New").id }; });
  const next: Automation = { ...a, name: a.name.trim().slice(0, 60), ai: a.ai?.trim() || undefined, acts, t: Date.now() };
  update((v) => {
    const i = v.automations.findIndex((x) => x.id === a.id);
    if (i >= 0) v.automations[i] = next;
    else v.automations.push(next);
  });
  return next;
}
export function deleteRule(id: string): void {
  const kept = structuredClone(vault().automations.find((a) => a.id === id));
  if (!kept) return;
  update((v) => { v.gone[id] = Date.now(); v.automations = v.automations.filter((a) => a.id !== id); });
  remember(`${kept.name || "The automation"} is deleted`, () => update((v) => { delete v.gone[id]; v.automations.push({ ...kept, t: Date.now() }); v.automations.sort((a, b) => a.order - b.order); }));
}
