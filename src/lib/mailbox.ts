import { landing, tabOf, machineAddress } from "../../shared/classify.ts";
import { openBytes, sealBytes } from "../../shared/crypto.ts";
import type { Body, Category, Folder, FolderState, Header, Role, SyncResult } from "../../shared/types.ts";
import * as idb from "./idb.ts";
import { cacheKey, session, vault } from "./session.ts";
import { noted } from "./noted.ts";
import { createStore } from "./store.ts";
import { breathe } from "./breathe.ts";
import { hasTab } from "./tabs.ts";

/**
 * Every message this device knows about, in memory, so that nothing the person does waits for a
 * disk or a server. The encrypted copy on disk follows a moment later.
 */

/** Folder path to UID. A UID of 0 means "moved here, and the server has not told us the number yet". */
export type Msg = Header & { id: string; acc: string; tid: string; at: Record<string, number>; /** The tab its text speaks for, worked out once. */ tab?: Category };

export type Thread = {
  id: string;
  acc: string;
  msgs: Msg[];
  /** Newest message, and the newest one somebody else wrote. */
  last: Msg;
  inbound: Msg | null;
  date: number;
  unread: boolean;
  starred: boolean;
  files: number;
  cat: Category;
  /** What it is, when the tab for that is turned off and `cat` is the next best. */
  kind: Category;
  roles: Set<string>;
  inbox: boolean;
};

type AccountIndex = { folders: Folder[]; states: Record<string, FolderState>; done: Record<string, boolean>; listed: number; /** Mail without a preview was asked about again, from today back to here. */ looked?: number };

const byId = new Map<string, Msg>();
const byUid = new Map<string, Map<number, Msg>>();
const threads = new Map<string, Thread>();
const threadMsgs = new Map<string, Set<Msg>>();
const refThread = new Map<string, string>();
/** Two conversations turned out to be one: the name it had, and the one it goes by now. */
const joined = new Map<string, string>();
const accounts = new Map<string, AccountIndex>();
/** People this person has written to. A reply from one of them always matters. */
const known = new Map<string, number>();

/** Messages with changes still on their way to the server. Sync must not undo them on screen. */
const pending = new Map<string, number>();
/** Goes up when everything is let go, so that work from before knows to stop. */
let life = 0;

export const mailbox = createStore<{ version: number; ready: boolean }>({ version: 0, ready: false });

let bumping = false;
function bump(): void {
  if (bumping) return;
  bumping = true;
  queueMicrotask(() => {
    bumping = false;
    settle();
    mailbox.set((s) => ({ version: s.version + 1 }));
  });
}

/* Lookups */

export const message = (id: string): Msg | undefined => byId.get(id);
/** A conversation goes by the message that came first, which can be another one after a reload or a merge. Every name it ever had still leads to it. */
export const thread = (id: string): Thread | undefined => (settle(), threads.get(id) ?? threads.get(whole(refThread.get(id) ?? id)));
export const allThreads = (): Iterable<Thread> => (settle(), threads.values());
export const messageCount = (): number => byId.size;
export const index = (acc: string): AccountIndex => {
  let a = accounts.get(acc);
  if (!a) accounts.set(acc, (a = { folders: [], states: {}, done: {}, listed: 0 }));
  return a;
};
export const folderByRole = (acc: string, role: Role): Folder | undefined => {
  const { folders } = index(acc);
  return folders.find((f) => f.role === role) ?? (role === "archive" ? folders.find((f) => f.role === "all") : undefined);
};
export const roleOf = (acc: string, path: string): string => index(acc).folders.find((f) => f.path === path)?.role ?? (path.toUpperCase() === "INBOX" ? "inbox" : path);
export const isKnown = (email: string): boolean => known.has(email.toLowerCase());
export const findByMid = (acc: string, mid: string): Msg | undefined => byId.get(`${acc}|${mid}`);

/* Threading: messages that name each other belong together, in whatever order they arrive. */

const stale = new Set<string>();

function whole(tid: string): string {
  let t = tid;
  for (let up = joined.get(t); up; up = joined.get(t)) t = up;
  if (t !== tid) joined.set(tid, t);
  return t;
}

function assign(m: Msg): void {
  if (m.thrid) {
    m.tid = `${m.acc}|g${m.thrid}`;
  } else {
    const names = [m.mid, ...m.refs].map((r) => `${m.acc}|${r}`);
    const found = new Set<string>();
    for (const n of names) {
      const t = refThread.get(n);
      if (t) found.add(whole(t));
    }
    const size = (tid: string) => threadMsgs.get(tid)?.size ?? 0;
    m.tid = m.id;
    // The longest one takes the others in.
    let most = -1;
    for (const t of found) if (size(t) > most) [m.tid, most] = [t, size(t)];
    for (const other of found) {
      if (other === m.tid) continue;
      for (const x of threadMsgs.get(other) ?? []) {
        x.tid = m.tid;
        into(m.tid, x);
      }
      threadMsgs.delete(other);
      threads.delete(other);
      stale.delete(other);
      joined.set(other, m.tid);
    }
    for (const n of names) refThread.set(n, m.tid);
  }
  into(m.tid, m);
}

function into(tid: string, m: Msg): void {
  let set = threadMsgs.get(tid);
  if (!set) threadMsgs.set(tid, (set = new Set()));
  set.add(m);
  stale.add(tid);
}

const mine = new Set<string>();
export const isMine = (email: string): boolean => mine.has(email.toLowerCase());
/** Sent from this very account. Mail from one of your accounts to another still arrives like any other mail. */
const own = new Map<string, Set<string>>();
export const wroteIt = (m: Pick<Msg, "acc" | "from">): boolean => own.get(m.acc)?.has(m.from.email.toLowerCase()) ?? false;

let rules = new Map<string, Category>();
let has = (_: Category): boolean => true;

function categorise(msgs: Msg[], inbound: Msg | null): Category {
  if (!inbound) return "important";
  const email = inbound.from.email.toLowerCase();
  const rule = rules.get(email) ?? rules.get(email.slice(email.indexOf("@")));
  if (rule) return rule;
  const sorted = noted(inbound)?.c;
  if (sorted) return sorted;
  if (msgs.some((m) => mine.has(m.from.email.toLowerCase()) && !m.draft)) return "important";
  const tab = (inbound.tab ??= tabOf(inbound));
  // A shop that got a question once still sends its receipts and offers.
  return known.has(email) && tab !== "money" && tab !== "promo" ? "important" : tab;
}

/** Written to for the first time since the last look: what they sent before matters now too. */
const met = new Set<string>();

/** Rebuild only the conversations that changed. With a time to stop at, the rest stays for the next call. */
function settle(until = Infinity): void {
  if (met.size) {
    for (const [tid, t] of threads) if (t.inbound && met.has(t.inbound.from.email.toLowerCase())) stale.add(tid);
    met.clear();
  }
  for (const tid of stale) {
    if (until !== Infinity && performance.now() > until) return;
    stale.delete(tid);
    const set = threadMsgs.get(tid);
    if (!set?.size) {
      threadMsgs.delete(tid);
      threads.delete(tid);
      continue;
    }
    const msgs = [...set].sort((a, b) => a.date - b.date);
    const roles = new Set<string>();
    let unread = false;
    let starred = false;
    let files = 0;
    let inbound: Msg | null = null;
    let last = msgs[0];
    for (const m of msgs) {
      for (const path in m.at) roles.add(roleOf(m.acc, path));
      if (!m.seen && !m.draft) unread = true;
      if (m.starred) starred = true;
      files += m.files;
      if (!m.draft) last = m;
      if (!m.draft && !wroteIt(m)) inbound = m;
    }
    const kind = categorise(msgs, inbound);
    threads.set(tid, { id: tid, acc: last.acc, msgs, last, inbound, date: last.date, unread, starred, files, kind, cat: inbound ? landing(kind, inbound.subject, has) : kind, roles, inbox: roles.has("inbox") });
  }
}

/** Only the tabs may have changed: everything else about a conversation stays as it is. */
function sortAgain(): void {
  settle();
  for (const [tid, t] of threads) {
    const kind = categorise(t.msgs, t.inbound);
    const cat = t.inbound ? landing(kind, t.inbound.subject, has) : kind;
    if (kind !== t.kind || cat !== t.cat) threads.set(tid, { ...t, kind, cat });
  }
}

/** Accounts or sender rules changed: who counts as "me", and what counts as important, may differ. */
export function refreshRules(): void {
  const before = [...own].map(([id, emails]) => [id, ...emails].join()).join();
  mine.clear();
  own.clear();
  for (const a of vault().accounts) {
    mine.add(a.email.toLowerCase());
    mine.add(a.auth.user.toLowerCase());
    own.set(a.id, new Set([a.email.toLowerCase(), a.auth.user.toLowerCase()]));
  }
  const v = vault();
  const on = new Set((["important", "other", "news", "promo", "money", "social"] as Category[]).filter((c) => hasTab(v, c)));
  // Important and Other always take mail, even for somebody who only looks at All.
  has = (c) => c === "important" || on.has(c) || (c === "other" && hasTab(v, "all"));
  rules = new Map(v.rules.map((r) => [r.id, r.tab ?? (r.promo ? "promo" : r.cat)]));
  if (before === [...own].map(([id, emails]) => [id, ...emails].join()).join()) sortAgain();
  else for (const tid of threadMsgs.keys()) stale.add(tid);
  bump();
}

/* Changes */

/**
 * On disk an account's messages are spread over boxes by their id, so that one change rewrites one box and not everything.
 * A large account gets more of them. Four times as many at once, because then box 5 of 24 only ever splits into 5, 29, 53 and 77.
 */
const BOXES = 24;
const FULL = 200;
type Shelf = { boxes: Set<Msg>[]; size: number };
const shelves = new Map<string, Shelf>();
const dirty = new Map<string, Set<number>>();

const empty = (n: number): Set<Msg>[] => Array.from({ length: n }, () => new Set<Msg>());
const shelf = (acc: string): Shelf => {
  let s = shelves.get(acc);
  if (!s) shelves.set(acc, (s = { boxes: empty(BOXES), size: 0 }));
  return s;
};
function boxOf(mid: string, boxes: number): number {
  let h = 0;
  for (let i = 0; i < mid.length; i++) h = (h * 31 + mid.charCodeAt(i)) | 0;
  return Math.abs(h) % boxes;
}
const touched = (acc: string): Set<number> => {
  let set = dirty.get(acc);
  if (!set) dirty.set(acc, (set = new Set()));
  return set;
};

function store(m: Msg): void {
  const s = shelf(m.acc);
  s.boxes[boxOf(m.mid, s.boxes.length)].add(m);
  if (++s.size <= s.boxes.length * FULL) return;
  const more = empty(s.boxes.length * 4);
  for (const box of s.boxes) for (const x of box) more[boxOf(x.mid, more.length)].add(x);
  s.boxes = more;
  rewrite(m.acc);
}
const rewrite = (acc: string): void => {
  const set = touched(acc);
  shelf(acc).boxes.forEach((_, i) => set.add(i));
  schedulePersist();
};

function mark(acc: string, mid?: string): void {
  const set = touched(acc);
  if (mid !== undefined) set.add(boxOf(mid, shelf(acc).boxes.length));
  schedulePersist();
}

/** Something in an account's index changed. */
export const touch = (acc: string): void => mark(acc);

const uidKey = (acc: string, path: string) => `${acc}|${path}`;

function place(m: Msg, path: string, uid: number): void {
  const old = m.at[path];
  const key = uidKey(m.acc, path);
  if (old) byUid.get(key)?.delete(old);
  m.at[path] = uid;
  if (uid) {
    let map = byUid.get(key);
    if (!map) byUid.set(key, (map = new Map()));
    map.set(uid, m);
  }
}

function unplace(m: Msg, path: string): void {
  const uid = m.at[path];
  if (uid === undefined) return;
  if (uid) byUid.get(uidKey(m.acc, path))?.delete(uid);
  delete m.at[path];
}

function learn(m: Msg): void {
  if (m.draft || !mine.has(m.from.email.toLowerCase())) return;
  for (const a of [...m.to, ...m.cc]) {
    const email = a.email.toLowerCase();
    if (!known.has(email)) {
      known.set(email, 0);
      if (mailbox.get().ready) met.add(email);
    }
    known.set(email, known.get(email)! + 1);
  }
}

function insert(acc: string, h: Header, at: Record<string, number>): Msg {
  const m: Msg = { ...h, id: `${acc}|${h.mid}`, acc, tid: "", at: {}, tab: undefined };
  byId.set(m.id, m);
  store(m);
  for (const path in at) place(m, path, at[path]);
  learn(m);
  assign(m);
  return m;
}

/** Mail this old is mail whose date got lost. */
const LOST = Date.UTC(1985, 0);
/** A preview line full of tags, from before Koel saw through senders who call a page plain text. */
const CODED = /^\s*<(!doctype html|html|head|body|meta|style|table|div|p|br|center|span|font)\b/i;
type Spot = { m: Msg; path: string; uid: number };
const spots = (acc: string, test: (m: Msg) => boolean): Spot[] => {
  const out: Spot[] = [];
  for (const box of shelves.get(acc)?.boxes ?? []) for (const m of box) {
    if (!test(m)) continue;
    const at = Object.entries(m.at).find(([, uid]) => uid);
    if (at) out.push({ m, path: at[0], uid: at[1] });
  }
  return out;
};
/** Messages without a proper date, and where they are. */
export const undated = (acc: string): Spot[] => spots(acc, (m) => m.date < LOST);
/** Messages without a preview line, newest first. Some were loaded before Koel knew to look further down for it. */
export const unpreviewed = (acc: string): Spot[] => spots(acc, (m) => (!m.snippet || CODED.test(m.snippet)) && !m.draft && m.date < (index(acc).looked ?? Infinity)).sort((a, b) => b.m.date - a.m.date);

export function upsert(acc: string, path: string, headers: Header[]): Msg[] {
  const fresh: Msg[] = [];
  for (const h of headers) {
    const have = byId.get(`${acc}|${h.mid}`);
    if (have) {
      place(have, path, h.uid);
      if (!pending.has(have.id)) {
        have.seen = h.seen;
        have.starred = h.starred;
        have.answered = h.answered;
      }
      if (!have.snippet || CODED.test(have.snippet)) Object.assign(have, { snippet: h.snippet, tab: undefined });
      // It came without a date once. Now there is one.
      if (have.date < LOST && h.date > LOST) have.date = h.date;
      stale.add(have.tid);
    } else fresh.push(insert(acc, h, { [path]: h.uid }));
    mark(acc, h.mid);
  }
  if (headers.length) bump();
  return fresh;
}

export function remove(m: Msg): void {
  for (const path in m.at) unplace(m, path);
  byId.delete(m.id);
  const s = shelf(m.acc);
  if (s.boxes[boxOf(m.mid, s.boxes.length)].delete(m)) s.size--;
  threadMsgs.get(m.tid)?.delete(m);
  stale.add(m.tid);
  mark(m.acc, m.mid);
  bodies.delete(m.id);
  // A whole folder can go at once. Its texts leave the disk together.
  if (gone.push(m.id) === 1) queueMicrotask(() => void idb.putMany("bodies", gone.splice(0).map((id) => [id, undefined])).catch(() => {}));
  bump();
}
const gone: string[] = [];

/** Bring the local copy of one folder in line with what the server said. Returns messages never seen before. */
export function applySync(acc: string, r: SyncResult): Msg[] {
  const idx = index(acc);
  if (r.error) return [];
  const key = uidKey(acc, r.path);
  if (r.reset) {
    for (const m of [...(byUid.get(key)?.values() ?? [])]) {
      unplace(m, r.path);
      if (!Object.keys(m.at).length) remove(m);
    }
    idx.done[r.path] = false;
  }
  const fresh = upsert(acc, r.path, r.added);
  const map = byUid.get(key);
  let changed = r.added.length > 0 || r.reset;
  for (const [uid, seen, starred, answered] of r.flags) {
    const m = map?.get(uid);
    if (!m || pending.has(m.id) || (m.seen === !!seen && m.starred === !!starred && m.answered === !!answered)) continue;
    m.seen = !!seen;
    m.starred = !!starred;
    m.answered = !!answered;
    stale.add(m.tid);
    mark(acc, m.mid);
    changed = true;
  }
  if (r.present && map) {
    const inside = (uid: number) => {
      let lo = 0;
      let hi = r.present!.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const [a, b] = r.present![mid];
        if (uid < a) hi = mid - 1;
        else if (uid > b) lo = mid + 1;
        else return true;
      }
      return false;
    };
    for (const [uid, m] of [...map]) {
      if (uid >= r.state.lo && !inside(uid) && !pending.has(m.id)) {
        unplace(m, r.path);
        stale.add(m.tid);
        mark(acc, m.mid);
        if (!Object.keys(m.at).length) remove(m);
        changed = true;
      }
    }
  }
  idx.states[r.path] = r.state;
  mark(acc);
  if (changed) bump();
  return fresh;
}

export function setFolders(acc: string, folders: Folder[]): void {
  const idx = index(acc);
  idx.listed = Date.now();
  if (JSON.stringify(folders) !== JSON.stringify(idx.folders)) {
    idx.folders = folders;
    for (const box of shelf(acc).boxes) for (const m of box) stale.add(m.tid);
    bump();
  }
  mark(acc);
}

/** The server made a folder for us, such as the first Archive. */
export function learnFolder(acc: string, path: string, role: string): void {
  const idx = index(acc);
  if (idx.folders.some((f) => f.path === path)) return;
  const roles = ["archive", "sent", "drafts", "trash", "junk"];
  setFolders(acc, [...idx.folders, { path, name: path.split("/").at(-1)!, ...(roles.includes(role) ? { role: role as Role } : {}) }]);
}

export const localCount = (acc: string, path: string): number => byUid.get(uidKey(acc, path))?.size ?? 0;
export const messagesIn = (acc: string, path: string): Iterable<Msg> => byUid.get(uidKey(acc, path))?.values() ?? [];

/* Edits the person makes. These are instant; the queue in actions.ts carries them to the server. */

export const hold = (ids: string[]): void => ids.forEach((id) => pending.set(id, (pending.get(id) ?? 0) + 1));
export const release = (ids: string[]): void =>
  ids.forEach((id) => {
    const n = (pending.get(id) ?? 1) - 1;
    if (n > 0) pending.set(id, n);
    else pending.delete(id);
  });

export function setFlags(ids: string[], flags: Partial<Pick<Msg, "seen" | "starred" | "answered">>): void {
  for (const id of ids) {
    const m = byId.get(id);
    if (!m) continue;
    Object.assign(m, flags);
    stale.add(m.tid);
    mark(m.acc, m.mid);
  }
  bump();
}

export function relocate(id: string, from: string | null, to: string | null, uid = 0): void {
  const m = byId.get(id);
  if (!m) return;
  if (from) unplace(m, from);
  if (to && !(uid === 0 && m.at[to])) place(m, to, uid);
  stale.add(m.tid);
  mark(m.acc, m.mid);
  bump();
}

/* Bodies: a small set in memory, all of them on disk. */

const bodies = new Map<string, Body>();
const MEMORY_BODIES = 80;

function remember(id: string, body: Body): void {
  bodies.delete(id);
  bodies.set(id, body);
  if (bodies.size > MEMORY_BODIES) bodies.delete(bodies.keys().next().value!);
}
export const bodyNow = (id: string): Body | undefined => bodies.get(id);

export async function cachedBody(id: string): Promise<Body | undefined> {
  const hot = bodies.get(id);
  if (hot) return hot;
  if (session.get().demo) return undefined;
  const data = await idb.get<Uint8Array<ArrayBuffer>>("bodies", id).catch(() => undefined);
  if (!data) return undefined;
  try {
    const body = await openBytes<Body>(cacheKey(), data);
    remember(id, body);
    return body;
  } catch {
    return undefined;
  }
}

export function saveBody(id: string, body: Body): void {
  remember(id, body);
  if (session.get().demo) return;
  void sealBytes(cacheKey(), body)
    .then((data) => idb.put("bodies", id, data))
    .catch(() => {});
}

export async function hasBody(ids: string[]): Promise<Set<string>> {
  const out = new Set(ids.filter((id) => bodies.has(id)));
  if (session.get().demo) return out;
  for (const id of await idb.among("bodies", ids).catch(() => [])) out.add(id);
  return out;
}

/* Disk */

type Row = Omit<Msg, "id" | "acc" | "tid" | "tab">;
let timer: ReturnType<typeof setTimeout> | undefined;

function schedulePersist(): void {
  if (session.get().demo || timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    void persist();
  }, 1200);
}

/** One at a time, or an older copy could land on top of a newer one. */
let writing: Promise<void> = Promise.resolve();
export const persist = (): Promise<void> => (writing = writing.then(write));

async function write(): Promise<void> {
  if (!dirty.size || session.get().status !== "open" || session.get().demo) return;
  const key = cacheKey();
  const mine = life;
  const work = new Map(dirty);
  dirty.clear();
  // How far each folder is read goes first. Mail that comes in during the rest is then written twice at worst, and never skipped.
  const items: [string, unknown][] = await Promise.all([...work.keys()].map(async (acc): Promise<[string, unknown]> => [`a:${acc}`, accounts.has(acc) ? await sealBytes(key, accounts.get(acc)) : undefined]));
  const boxes = [...work].flatMap(([acc, set]) => [...set].map((b) => ({ acc, b })));
  for (let i = 0; i < boxes.length && mine === life; i += 8) {
    items.push(...(await Promise.all(boxes.slice(i, i + 8).map(async ({ acc, b }): Promise<[string, unknown]> => {
      const rows = [...(shelves.get(acc)?.boxes[b] ?? [])].map(({ id: _id, acc: _acc, tid: _tid, tab: _tab, ...row }): Row => row);
      return [`m:${acc}:${b}`, rows.length ? await sealBytes(key, rows) : undefined];
    }))));
  }
  if (mine !== life) return;
  // Messages and folder positions land in one transaction, so a crash can never leave a gap between them.
  await idb.putMany("index", items).catch(() => {
    if (mine === life) for (const [acc, set] of work) for (const b of set) touched(acc).add(b);
  });
}

/** What may be done in one go before the page gets to draw and answer again. */
const SLICE = 12;

export async function load(): Promise<void> {
  reset();
  refreshRules();
  if (session.get().demo) return mailbox.set((s) => ({ version: s.version + 1, ready: true }));
  const mine = life;
  const live = new Set(vault().accounts.map((a) => a.id));
  const key = cacheKey();
  const orphans: [string, unknown][] = [];
  const found: { acc: string; box: number; row: Row }[] = [];
  const size = new Map<string, { rows: number; boxes: number }>();
  await idb.each<Uint8Array<ArrayBuffer>>("index", async (k, data) => {
    const [kind, acc, box] = k.split(":");
    if (!live.has(acc)) return void orphans.push([k, undefined]);
    try {
      const value = await openBytes<unknown>(key, data);
      if (mine !== life) return;
      if (kind === "a") return void accounts.set(acc, value as AccountIndex);
      const rows = value as Row[];
      for (const row of rows) found.push({ acc, box: +box, row });
      const s = size.get(acc) ?? { rows: 0, boxes: BOXES };
      s.rows += rows.length;
      while (+box >= s.boxes) s.boxes *= 4;
      size.set(acc, s);
    } catch {
      orphans.push([k, undefined]);
    }
  }).catch(() => {});
  if (mine !== life) return;
  const again = new Set<string>();
  for (const [acc, s] of size) {
    let n = s.boxes;
    while (s.rows > n * FULL) n *= 4;
    if (n !== s.boxes) again.add(acc);
    shelves.set(acc, { boxes: empty(n), size: 0 });
  }
  let until = performance.now() + SLICE;
  const pause = async (): Promise<boolean> => {
    if (performance.now() > until) {
      await breathe();
      until = performance.now() + SLICE;
    }
    return mine === life;
  };
  // Newest first, the order of the list. Everything that later goes through all of it in that order is faster for it.
  found.sort((a, b) => b.row.date - a.row.date);
  for (let i = 0; i < found.length; i++) {
    if (i % 64 === 0 && !(await pause())) return;
    const { acc, box, row } = found[i];
    // Two open windows may have spread the same mail differently. It is taken once, and then written down in order again.
    if (byId.has(`${acc}|${row.mid}`) || boxOf(row.mid, size.get(acc)!.boxes) !== box) again.add(acc);
    if (!byId.has(`${acc}|${row.mid}`)) insert(acc, row, row.at);
  }
  found.length = 0;
  while (stale.size) {
    settle(until);
    if (!(await pause())) return;
  }
  if (orphans.length) void idb.putMany("index", orphans).catch(() => {});
  again.forEach(rewrite);
  mailbox.set((s) => ({ version: s.version + 1, ready: true }));
  // Shows up in the browser's performance tools: the moment the saved mail is on screen.
  performance.mark("koel:mail");
}

export function reset(): void {
  life++;
  for (const map of [byId, byUid, threads, threadMsgs, refThread, joined, shelves, accounts, known, pending, dirty, bodies]) map.clear();
  for (const set of [stale, met, mine]) set.clear();
  own.clear();
  clearTimeout(timer);
  timer = undefined;
  mailbox.set((s) => ({ version: s.version + 1, ready: false }));
}

export function forgetAccount(acc: string): void {
  for (const box of shelves.get(acc)?.boxes ?? []) for (const m of [...box]) remove(m);
  accounts.delete(acc);
  shelves.delete(acc);
  dirty.delete(acc);
  void idb.keys("index").then((ks) => idb.putMany("index", ks.filter((k) => k.split(":")[1] === acc).map((k) => [k, undefined])));
  bump();
}

/* People, for the To field */

export type Person = { name: string; email: string; score: number };
let peopleAt = -1;
let peopleCache: Person[] = [];

export function people(): Person[] {
  const v = mailbox.get().version;
  if (peopleAt >= 0 && v - peopleAt < 20) return peopleCache;
  const map = new Map<string, Person>();
  const now = Date.now();
  const add = (name: string, email: string, weight: number) => {
    const key = email.toLowerCase();
    // Also the ones written to: unsubscribing by mail goes to such an address.
    if (!key || mine.has(key) || machineAddress(key)) return;
    const p = map.get(key);
    if (p) {
      p.score += weight;
      if (name && (!p.name || p.name.includes("@"))) p.name = name;
    } else map.set(key, { name, email: key, score: weight });
  };
  for (const m of byId.values()) {
    const recency = 1 / (1 + (now - m.date) / (30 * 86_400_000));
    if (mine.has(m.from.email.toLowerCase())) for (const a of [...m.to, ...m.cc]) add(a.name, a.email, 8 * recency);
    else if (m.cat === "important") {
      add(m.from.name, m.from.email, recency);
      for (const a of m.cc) add(a.name, a.email, 0.2 * recency);
    }
  }
  peopleAt = v;
  return (peopleCache = [...map.values()].sort((a, b) => b.score - a.score));
}
