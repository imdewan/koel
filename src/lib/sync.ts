import type { Account, Role, SyncRequest } from "../../shared/types.ts";
import { retryNow, wakeReminders } from "./actions.ts";
import { api, ApiError } from "./api.ts";
import { forgetFiles } from "./files.ts";
import {
  allThreads, applySync, bodyNow, cachedBody, folderByRole, hasBody, index, localCount, message, messagesIn, type Msg, remove, saveBody, setFolders, thread, touch, undated, unpreviewed, upsert,
} from "./mailbox.ts";
import { runOutbox, runScheduled } from "./outbox.ts";
import { warmPictures } from "./pictures.ts";
import { pull, session, vault, unsaved } from "./session.ts";
import { remoteTerms } from "./search.ts";
import { homeOf, scope, type Sync, type Trouble, troubleOf, ui } from "./ui.ts";
import { listing, tabFor } from "./view.ts";

/**
 * Keeps the local mailbox current. The order matters more than the speed: the newest inbox page
 * first, so there is something to read at once, then the rest, then history in the background.
 */

const FIRST_PAGE = 100;
const PAGE = 250;
const FAST = ["inbox"] as const;
const COMMON: Role[] = ["inbox", "sent", "drafts"];
const REST: Role[] = ["archive", "trash", "junk"];
const MAX_LOCAL = 20_000;

const running = new Map<string, Promise<void>>();
const again = new Map<string, Set<string>>();
/** What went wrong with an account last time, and with which version of its login. */
const failed = new Map<string, Trouble & { login: number }>();
/** Accounts whose server did not answer: how often in a row, since when, and when it is asked again. Most are back within seconds. */
const waiting = new Map<string, { times: number; since: number; timer?: ReturnType<typeof setTimeout> }>();
const WAIT = [5, 15, 30, 60, 120, 240];
/** What is over by then stays between Koel and the server. Nobody has to know about a hiccup. */
const QUIET = 15_000;
let generation = 0;
/** What looks at new mail before anybody is told about it. */
let whenFresh: (a: Account, fresh: Msg[]) => void = () => {};
export const onFresh = (fn: typeof whenFresh): void => void (whenFresh = fn);

const status = (acc: string, value: Sync | undefined) => ui.set((s) => ({ syncing: { ...s.syncing, [acc]: value } }));

function requests(acc: string, roles: readonly Role[], extra: string[] = []): SyncRequest[] {
  const idx = index(acc);
  const paths = new Set([...roles.map((r) => folderByRole(acc, r)?.path).filter((p): p is string => !!p), ...extra]);
  return [...paths].map((path) => ({ path, state: idx.states[path], limit: FIRST_PAGE }));
}

/** The folder on screen is kept as fresh as the inbox. */
function onScreen(acc: string): string[] {
  const { view } = ui.get();
  const path = view.kind === "folder" ? (view.acc === acc ? view.path : undefined) : view.kind === "role" ? folderByRole(acc, view.role)?.path : undefined;
  return path ? [path] : [];
}
let looking = "";
ui.subscribe(() => {
  const { view } = ui.get();
  const now = view.kind === "folder" ? `${view.acc}|${view.path}` : view.kind === "role" ? view.role : "";
  if (now === looking) return;
  looking = now;
  if (now && session.get().status === "open" && !session.get().demo) for (const a of scope()) for (const path of onScreen(a.id)) nudge(a.id, path);
});

async function pass(a: Account, roles: readonly Role[], extra: string[] = [], quick = false): Promise<Msg[]> {
  const inbox = folderByRole(a.id, "inbox")?.path;
  const wasEmpty = !index(a.id).states[inbox ?? ""];
  const results = await api.mail.sync(a, requests(a.id, roles, extra).map((r) => (quick ? { ...r, quick } : r)));
  const fresh: Msg[] = [];
  for (const r of results) {
    const added = applySync(a.id, r);
    if (r.path === inbox && !wasEmpty) fresh.push(...added);
  }
  return fresh;
}

/** One account, one sync at a time. A request that arrives meanwhile is folded into the next run. */
export function syncAccount(a: Account, depth: "quick" | "full" = "quick", extra: string[] = []): Promise<void> {
  const busy = running.get(a.id);
  if (busy) {
    const set = again.get(a.id) ?? new Set();
    extra.forEach((p) => set.add(p));
    if (depth === "full") set.add("*");
    again.set(a.id, set);
    return busy;
  }
  const mine = generation;
  const wait = waiting.get(a.id);
  clearTimeout(wait?.timer);
  if (wait) wait.timer = undefined;
  const job = (async () => {
    const idx = index(a.id);
    const first = !Object.keys(idx.states).length;
    // What is known to be wrong stays on screen while Koel tries again by itself.
    if ((first || depth === "full") && !troubleOf(ui.get().syncing[a.id])) status(a.id, "busy");
    try {
      if (!idx.folders.length || Date.now() - idx.listed > 3600_000) setFolders(a.id, await api.mail.folders(a));
      if (mine !== generation) return;
      if (first) {
        ui.set((s) => ({ firstSync: { ...s.firstSync, [a.id]: true } }));
        await pass(a, FAST);
        ui.set((s) => ({ firstSync: { ...s.firstSync, [a.id]: false } }));
      }
      const whole = depth === "full" || first;
      const fresh = await pass(a, whole ? COMMON : FAST, [...extra, ...onScreen(a.id)], !whole);
      if (mine !== generation) return;
      if (fresh.length) {
        whenFresh(a, fresh);
        notify(a, fresh);
      }
      // Folders of their own too, once they have been opened here.
      if (depth === "full" || first) await pass(a, REST, Object.keys(index(a.id).states).filter((p) => index(a.id).folders.some((f) => f.path === p && !f.role)).slice(0, 15));
      waiting.delete(a.id);
      failed.delete(a.id);
      status(a.id, undefined);
      if (!ui.get().online) ui.set({ online: true });
      void prefetch();
      void mend(a).catch(() => mended.delete(a.id));
      if (first || depth === "full") void backfill(a, mine);
    } catch (err) {
      if (mine !== generation) return;
      ui.set((s) => ({ firstSync: { ...s.firstSync, [a.id]: false } }));
      const e = err as ApiError;
      if (e.status === 0 || e.code === "session") {
        // Not about this account: there is no connection, or nobody is signed in to Koel any more.
        if (e.status === 0) ui.set({ online: false });
        status(a.id, undefined);
        return;
      }
      // After too many wrong passwords the server asks to wait. The password is still what is wrong.
      const before = failed.get(a.id);
      const now = e.status === 429 && before?.fix ? before : { why: e.message, fix: e.code === "auth" || e.code === "blocked", login: a.t };
      failed.set(a.id, now);
      if (now.fix) {
        waiting.delete(a.id);
        return status(a.id, { why: now.why, fix: true });
      }
      const { times, since } = waiting.get(a.id) ?? { times: 0, since: Date.now() };
      // What was asked for meanwhile would only fail the same way. It goes along with the next try.
      const more = [...(again.get(a.id) ?? [])];
      again.delete(a.id);
      waiting.set(a.id, {
        times: times + 1,
        since,
        timer: setTimeout(() => {
          const still = vault().accounts.find((x) => x.id === a.id);
          if (mine === generation && still) void syncAccount(still, more.includes("*") ? "full" : depth, [...extra, ...more.filter((p) => p !== "*")]);
        }, WAIT[Math.min(times, WAIT.length - 1)]! * 1000),
      });
      status(a.id, Date.now() - since < QUIET ? (first ? "busy" : undefined) : { why: now.why, fix: false });
    }
  })().finally(() => {
    running.delete(a.id);
    const next = again.get(a.id);
    again.delete(a.id);
    if (next && mine === generation) void syncAccount(a, next.has("*") ? "full" : "quick", [...next].filter((p) => p !== "*"));
  });
  running.set(a.id, job);
  return job;
}

/** A quick look leaves out accounts that wait for a person, or for their own next try. `back` is for when somebody returns to Koel: then it is worth asking at once. */
export function syncAll(depth: "quick" | "full" = "quick", back = false): Promise<void[]> {
  const due = (a: Account) => depth === "full" || (!(failed.get(a.id)?.fix && failed.get(a.id)?.login === a.t) && (back || !waiting.get(a.id)?.timer));
  return Promise.all(vault().accounts.filter(due).map((a) => syncAccount(a, depth)));
}

/** Somebody asked for it, so they see that it happens, and hear about it at once when it does not work. */
export async function lookAgain(accounts: Account[], extra: string[] = []): Promise<(Trouble & { email: string })[]> {
  for (const a of accounts) {
    waiting.set(a.id, { times: 1, ...waiting.get(a.id), since: 0 });
    status(a.id, "busy");
  }
  await Promise.all(accounts.map((a) => syncAccount(a, "full", extra)));
  return accounts.flatMap((a) => { const f = failed.get(a.id); return f ? [{ why: f.why, fix: f.fix, email: a.email }] : []; });
}

/** Something changed in a folder: look again soon. */
const nudges = new Map<string, ReturnType<typeof setTimeout>>();
export function nudge(acc: string, path?: string): void {
  clearTimeout(nudges.get(acc));
  nudges.set(acc, setTimeout(() => {
    const a = vault().accounts.find((x) => x.id === acc);
    if (a) void syncAccount(a, "quick", path ? [path] : []);
  }, 250));
}

/** Mail that was loaded without a date stood at the very end of the list, in 1970. Asked for again, it gets one. */
const mended = new Set<string>();
async function mend(a: Account): Promise<void> {
  if (mended.has(a.id) || session.get().demo) return;
  mended.add(a.id);
  for (const { m, path, uid } of undated(a.id).slice(0, 20)) {
    const h = (await api.mail.older(a, path, 1, 1, [uid])).headers.find((x) => x.uid === uid);
    if (!h || h.date <= m.date) continue;
    // Without an id of its own, the date was part of its name here.
    if (h.mid !== m.mid) remove(m);
    upsert(a.id, path, [h]);
  }
  // And mail without a preview line gets one, a few hundred each time Koel is opened.
  for (let page = 0; page < 6; page++) {
    await idle();
    const part = unpreviewed(a.id).slice(0, 80);
    if (!part.length) break;
    const byPath = new Map<string, number[]>();
    for (const { path, uid } of part) byPath.set(path, [...(byPath.get(path) ?? []), uid]);
    for (const [path, uids] of byPath) upsert(a.id, path, (await api.mail.older(a, path, 1, uids.length, uids)).headers);
    index(a.id).looked = part.at(-1)!.m.date;
    touch(a.id);
  }
}

/* History, a page at a time, only while nothing else is going on */

const idle = () => new Promise<void>((done) => ("requestIdleCallback" in window ? requestIdleCallback(() => done(), { timeout: 2000 }) : setTimeout(done, 50)));
const filling = new Set<string>();

async function backfill(a: Account, mine: number): Promise<void> {
  if (filling.has(a.id) || session.get().demo) return;
  filling.add(a.id);
  try {
    const horizon = Date.now() - vault().settings.historyDays * 86_400_000;
    for (const role of ["inbox", "sent", "archive"] as Role[]) {
      const folder = folderByRole(a.id, role);
      if (!folder) continue;
      while (mine === generation && localCount(a.id, folder.path) < MAX_LOCAL) {
        const idx = index(a.id);
        const state = idx.states[folder.path];
        if (!state || idx.done[folder.path]) break;
        let oldest = Infinity;
        for (const m of messagesIn(a.id, folder.path)) if (m.date < oldest) oldest = m.date;
        // The inbox is always fetched whole, because "done" has to mean done.
        if (role !== "inbox" && oldest < horizon) break;
        await idle();
        if (!(await loadOlder(a, folder.path))) break;
      }
    }
  } catch {
    // The next full sync picks up where this stopped.
  } finally {
    filling.delete(a.id);
  }
}

/** Fetch the next older page of a folder. Returns whether there may be more. */
export async function loadOlder(a: Account, path: string): Promise<boolean> {
  const idx = index(a.id);
  const state = idx.states[path];
  if (!state || idx.done[path]) return false;
  const { headers, done } = await api.mail.older(a, path, state.lo, PAGE);
  if (!index(a.id).states[path]) return false;
  upsert(a.id, path, headers);
  idx.states[path] = { ...idx.states[path], lo: headers.reduce((n, h) => Math.min(n, h.uid), state.lo) };
  if (done) idx.done[path] = true;
  return !done && headers.length > 0;
}

/** The person scrolled to the end: fetch the next page of whatever they are looking at. */
let more: Promise<boolean> | null = null;
export function loadMore(): Promise<boolean> {
  const { view } = ui.get();
  const roles: Record<string, Role[]> = { inbox: ["inbox"], starred: [], reminders: [], scheduled: [], search: [], folder: [], role: view.kind === "role" ? [view.role === "archive" ? "archive" : view.role] : [] };
  const jobs: Promise<boolean>[] = [];
  for (const a of scope()) {
    if (view.kind === "folder") {
      if (a.id === view.acc) jobs.push(index(a.id).states[view.path] ? loadOlder(a, view.path) : syncAccount(a, "quick", [view.path]).then(() => true));
      continue;
    }
    for (const role of roles[view.kind]) {
      const path = folderByRole(a.id, role)?.path ?? (role === "archive" ? folderByRole(a.id, "all")?.path : undefined);
      if (path) jobs.push(loadOlder(a, path));
    }
  }
  more ??= Promise.all(jobs.map((j) => j.catch(() => false))).then((r) => r.some(Boolean)).finally(() => (more = null));
  return more;
}

/** Ask the mail servers too, for anything older than what is kept here. */
export async function searchServers(text: string, signal: AbortSignal): Promise<{ failed: string[] }> {
  const ways = remoteTerms(text).filter((t) => Object.values(t).some((v) => v !== undefined));
  const failed: string[] = [];
  if (!ways.length) return { failed };
  await Promise.all(scope().map(async (a) => {
    try {
      for (const terms of ways) {
        const results = await api.mail.search(a, terms, 60);
        if (signal.aborted || !vault().accounts.some((x) => x.id === a.id)) return;
        for (const r of results) upsert(a.id, r.path, r.headers);
      }
    } catch {
      failed.push(a.email);
    }
  }));
  return { failed };
}

/* Bodies */

const fetching = new Map<string, { job: Promise<void>; ahead: boolean }>();

const locate = (m: Msg): { path: string; uid: number } | null => {
  for (const path in m.at) if (m.at[path]) return { path, uid: m.at[path] };
  return null;
};

async function fetchGroup(a: Account, path: string, msgs: Msg[], ahead: boolean): Promise<void> {
  const byUid = new Map(msgs.map((m) => [m.at[path], m.id]));
  const got = await api.mail.bodies(a, path, [...byUid.keys()], ahead);
  for (const body of got) {
    const id = byUid.get(body.uid);
    if (id && message(id)) saveBody(id, body);
  }
}

/** Make sure these messages can be shown. Resolves once every one of them is in memory. */
export async function ensureBodies(msgs: Msg[], ahead = false): Promise<void> {
  const need: Msg[] = [];
  const waits: Promise<unknown>[] = [];
  for (const m of msgs) {
    if (bodyNow(m.id)) continue;
    const busy = fetching.get(m.id);
    // Something fetched ahead of time may sit behind a long sync. Whoever clicked does not wait for that.
    if (busy && (ahead || !busy.ahead)) waits.push(busy.job);
    else need.push(m);
  }
  const cached = await Promise.all(need.map((m) => cachedBody(m.id)));
  const missing = need.filter((_, i) => !cached[i]);
  const groups = new Map<string, Msg[]>();
  for (const m of missing) {
    const at = locate(m);
    if (!at) continue;
    const key = `${m.acc}|${at.path}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  for (const [key, group] of groups) {
    const acc = key.slice(0, key.indexOf("|"));
    const a = vault().accounts.find((x) => x.id === acc);
    if (!a) continue;
    const job: Promise<void> = fetchGroup(a, key.slice(key.indexOf("|") + 1), group, ahead).finally(() => group.forEach((m) => fetching.get(m.id)?.job === job && fetching.delete(m.id)));
    group.forEach((m) => fetching.set(m.id, { job, ahead }));
    waits.push(job);
  }
  await Promise.all(waits);
}

/** Quietly fetch what is most likely to be opened next, so opening it is instant. */
let prefetching = false;
export async function prefetch(): Promise<void> {
  if (prefetching || session.get().status !== "open") return;
  prefetching = true;
  try {
    const top = listing().threads.slice(0, 30);
    for (const t of allThreads()) {
      if (top.length >= 60) break;
      if (t.unread && t.cat === "important" && t.roles.has("inbox") && !top.includes(t)) top.push(t);
    }
    const msgs = top.flatMap((t) => t.msgs.filter((m) => !m.seen || m === t.last).slice(-3)).filter((m) => m.size < 3_000_000);
    warmPictures(new Set(msgs.filter((m) => m.auth !== "fail").map((m) => m.from.email)));
    const have = await hasBody(msgs.map((m) => m.id));
    const need = msgs.filter((m) => !have.has(m.id) && !fetching.has(m.id));
    for (let i = 0; i < need.length; i += 12) {
      await idle();
      await ensureBodies(need.slice(i, i + 12), true);
    }
  } catch {
    // Only a head start. Opening the message will fetch it.
  } finally {
    prefetching = false;
  }
}

export const warm = (ids: string[]): void => {
  const msgs = ids.flatMap((id) => thread(id)?.msgs.slice(-4) ?? []);
  if (msgs.length) void ensureBodies(msgs, true).catch(() => {});
};

/* New mail */

function quietNow(a: Account): boolean {
  const q = vault().profiles.find((p) => p.id === a.profileId)?.quiet;
  if (!q) return false;
  const now = new Date();
  if (q.weekends && (now.getDay() === 0 || now.getDay() === 6)) return true;
  const m = now.getHours() * 60 + now.getMinutes();
  return q.from <= q.to ? m >= q.from && m < q.to : m >= q.from || m < q.to;
}

export function openFromNotice(id: string): void {
  const m = message(id);
  const t = m && thread(m.tid);
  if (!t) return;
  const a = vault().accounts.find((x) => x.id === m.acc);
  const home = homeOf(a?.profileId);
  ui.set({ profileId: home, accountId: null, view: { kind: "inbox" }, split: tabFor(t, home), open: t.id, focus: t.id, settings: null, overlay: null });
}

function notify(a: Account, fresh: Msg[]): void {
  if (!vault().settings.notifications || quietNow(a) || typeof Notification === "undefined" || Notification.permission !== "granted") return;
  if (document.hasFocus()) return;
  const worth = fresh.filter((m) => !m.seen && thread(m.tid)?.cat === "important" && Date.now() - m.date < 3600_000);
  for (const m of worth.slice(0, 3)) {
    const title = m.from.name || m.from.email;
    const options = { body: `${m.subject}\n${m.snippet}`.slice(0, 180), tag: m.id, data: m.id };
    try {
      new Notification(title, options).onclick = () => {
        window.focus();
        window.koel?.focus();
        openFromNotice(m.id);
      };
    } catch {
      // Android only shows notifications through the service worker, which sends the click back here.
      void navigator.serviceWorker?.ready.then((reg) => reg.showNotification(title, options));
    }
  }
}

/* The clock */

let timers: ReturnType<typeof setInterval>[] = [];
let lastQuick = 0;
let lastFull = 0;
let lastPull = 0;
/** When somebody last touched Koel, and since when it is out of sight. An open tab nobody looks at asks less and less often. */
let lastTouch = Date.now();
let hiddenAt = 0;
const MINUTE = 60_000;
const used = (): boolean => !document.hidden && Date.now() - lastTouch < 3 * MINUTE;
const settings = (): void => {
  lastPull = Date.now();
  void pull().catch(() => {});
};
const touched = (): void => {
  const away = Date.now() - lastTouch;
  lastTouch = Date.now();
  if (away > 2 * MINUTE) wake();
};

function beat(): void {
  if (session.get().status !== "open") return;
  wakeReminders();
  void runScheduled();
  void runOutbox();
  const now = Date.now();
  const hidden = document.hidden;
  hiddenAt = hidden ? hiddenAt || now : 0;
  // The desktop app is told about new mail the moment it lands, so it only needs a slow safety net.
  const every = !ui.get().online ? 20_000 : window.koel ? 2 * MINUTE : hidden ? (now - hiddenAt > 20 * MINUTE ? 5 : 2) * MINUTE : used() ? 25_000 : MINUTE;
  if (now - lastFull > (hidden && !window.koel ? 30 : 5) * MINUTE) {
    lastFull = lastQuick = now;
    void syncAll("full");
  } else if (now - lastQuick > every) {
    lastQuick = now;
    void syncAll("quick");
  }
  // What another device or an agent changed, like a mail to send later. Coming back to Koel asks at once.
  if (now - lastPull > (unsaved() || !ui.get().online ? 0.4 : used() ? 2 : 10) * MINUTE) settings();
}

const wake = () => {
  if (document.hidden) return;
  retryNow();
  const now = Date.now();
  if (now - lastQuick > 8000) {
    lastQuick = now;
    void syncAll("quick", true);
    settings();
  }
};
const cameBack = () => {
  ui.set({ online: true });
  window.koel?.backOnline();
  lastQuick = 0;
  wake();
};
const TOUCHES = ["pointerdown", "pointermove", "keydown", "wheel"];
const wentAway = () => ui.set({ online: false });

export function startSync(): void {
  stopSync();
  if (session.get().demo) {
    timers = [setInterval(() => { wakeReminders(); void runScheduled(); }, 5000)];
    void syncAll("full");
    return;
  }
  lastFull = lastQuick = Date.now();
  void syncAll("full");
  settings();
  timers = [setInterval(beat, 5000)];
  for (const event of TOUCHES) window.addEventListener(event, touched, { passive: true });
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("focus", wake);
  window.addEventListener("online", cameBack);
  window.addEventListener("offline", wentAway);
}

export function stopSync(): void {
  generation++;
  timers.forEach(clearInterval);
  timers = [];
  running.clear();
  again.clear();
  for (const w of waiting.values()) clearTimeout(w.timer);
  waiting.clear();
  failed.clear();
  fetching.clear();
  filling.clear();
  forgetFiles();
  for (const event of TOUCHES) window.removeEventListener(event, touched);
  document.removeEventListener("visibilitychange", wake);
  window.removeEventListener("focus", wake);
  window.removeEventListener("online", cameBack);
  window.removeEventListener("offline", wentAway);
  ui.set({ syncing: {}, firstSync: {} });
}
