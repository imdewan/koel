import { newId, type Category, type MailOp, type Role } from "../../shared/types.ts";
import { sealJson, openJson } from "../../shared/crypto.ts";
import { api, ApiError } from "./api.ts";
import * as idb from "./idb.ts";
import { findByMid, folderByRole, hold, learnFolder, message, type Msg, refreshRules, release, relocate, setFlags, thread } from "./mailbox.ts";
import { cacheKey, session, update, vault } from "./session.ts";
import { nudge } from "./sync.ts";
import { tabName } from "./tabs.ts";
import { toast, ui } from "./ui.ts";
import { fullDate } from "./when.ts";

/**
 * Every change happens on screen first, then travels to the server from a queue that survives
 * reloads and time offline. One queue per account, in order, so a change and its undo can never
 * arrive the wrong way round.
 */
type Job =
  | { id: string; acc: string; kind: "move"; ids: string[]; from: string; to: Role | string; /** Their numbers in that folder, noted before they left it on screen. */ uids: Record<string, number> }
  | { id: string; acc: string; kind: "flag"; ids: string[]; flag: "seen" | "starred" | "answered"; on: boolean };

const queues = new Map<string, Job[]>();
const active = new Set<string>();
const retry = new Map<string, number>();

const FLAG = { seen: "\\Seen", starred: "\\Flagged", answered: "\\Answered" };
const localPath = (acc: string, to: string): string | null => folderByRole(acc, to as Role)?.path ?? (/^(inbox|archive|trash|junk|drafts|sent|all)$/.test(to) ? null : to);

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function saveQueue(): void {
  if (session.get().demo) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const all = [...queues.values()].flat();
    try {
      await idb.put("meta", "queue", all.length ? await sealJson(cacheKey(), all) : undefined);
    } catch {
      // Locked while saving. The change is already on its way to the server.
    }
  }, 50);
}

export async function loadQueue(): Promise<void> {
  queues.clear();
  active.clear();
  if (session.get().demo) return;
  const data = await idb.get<string>("meta", "queue").catch(() => undefined);
  if (!data) return;
  const jobs = await openJson<Job[]>(cacheKey(), data).catch(() => []);
  for (const job of jobs) {
    hold(job.ids);
    // Koel may have been closed before the change itself was saved. Made again, it looks the way it was left.
    if (job.kind === "flag") setFlags(job.ids, { [job.flag]: job.on });
    else for (const id of job.ids) if (message(id)?.at[job.from] !== undefined) relocate(id, job.from, localPath(job.acc, job.to));
    enqueue(job);
  }
}

export const clearQueue = (): void => {
  queues.clear();
  active.clear();
};

function enqueue(job: Job): void {
  const q = queues.get(job.acc) ?? [];
  q.push(job);
  queues.set(job.acc, q);
  saveQueue();
  void drain(job.acc);
}

/** So many messages go into one change, and so many changes into one request. The server turns a longer list down. */
const PART = 500;
const AT_ONCE = 4;

function toOps(job: Job): { op: MailOp; ids: string[] }[] {
  const byPath = new Map<string, { uids: number[]; ids: string[] }>();
  for (const id of job.ids) {
    const m = message(id);
    if (!m) continue;
    // A folder the server had yet to create is queued by its role, and has a real path by now.
    const paths = job.kind === "move" ? [localPath(job.acc, job.from) ?? job.from] : Object.keys(m.at);
    for (const path of paths) {
      const uid = job.kind === "move" ? job.uids?.[id] || m.at[path] || landed.get(`${id}|${path}`) : m.at[path];
      if (!uid) continue;
      const g = byPath.get(path) ?? { uids: [], ids: [] };
      g.uids.push(uid);
      g.ids.push(id);
      byPath.set(path, g);
      if (job.kind === "flag") break;
    }
  }
  const parts = [...byPath].flatMap(([path, g]) => Array.from({ length: Math.ceil(g.ids.length / PART) }, (_, i) => [path, { uids: g.uids.slice(i * PART, (i + 1) * PART), ids: g.ids.slice(i * PART, (i + 1) * PART) }] as const));
  return parts.map(([path, { uids, ids }]) => ({
    ids,
    op: job.kind === "move" ? { op: "move", path, uids, to: job.to } : { op: "flag", path, uids, ...(job.on ? { add: [FLAG[job.flag]] } : { remove: [FLAG[job.flag]] }) },
  }));
}

async function drain(acc: string): Promise<void> {
  if (active.has(acc)) return;
  active.add(acc);
  try {
    for (;;) {
      const job = queues.get(acc)?.[0];
      const account = vault().accounts.find((a) => a.id === acc);
      if (!job || !account || session.get().status !== "open") return;
      const work = toOps(job);
      // Nothing to go by. Better to show what the server has than to pretend.
      if (!work.length && job.kind === "move") nudge(acc, job.from);
      try {
        const results: Awaited<ReturnType<typeof api.mail.ops>> = [];
        for (let i = 0; i < work.length; i += AT_ONCE) results.push(...(await api.mail.ops(account, work.slice(i, i + AT_ONCE).map((w) => w.op))));
        results.forEach((r, i) => {
          if (!r.ok) throw new ApiError(r.error ?? "The mail server refused that change.", 400);
          if (job.kind === "move" && r.to) {
            learnFolder(acc, r.to, job.to);
            const map = new Map(r.uidMap);
            const uids = (work[i].op as { uids: number[] }).uids;
            work[i].ids.forEach((id, n) => {
              const uid = map.get(uids[n]);
              // Skip if a later change has already taken the message somewhere else on screen.
              const at = message(id)?.at;
              if (uid && at && (at[r.to!] !== undefined || !Object.keys(at).length)) relocate(id, null, r.to!, uid);
              else if (uid) landed.set(`${id}|${r.to}`, uid);
            });
            if (!map.size) nudge(acc, r.to);
          }
        });
        retry.delete(acc);
        ui.set({ online: true });
      } catch (err) {
        if (err instanceof ApiError && err.transient) {
          const wait = Math.min(60_000, (retry.get(acc) ?? 1000) * 2);
          retry.set(acc, wait);
          if (err.status === 0) ui.set({ online: false });
          setTimeout(() => void drain(acc), wait);
          return;
        }
        revert(job);
        toast((err as Error).message, { tone: "error" });
      }
      const q = queues.get(acc);
      if (q?.[0] === job) q.shift();
      release(job.ids);
      saveQueue();
    }
  } finally {
    active.delete(acc);
  }
}

/** Where a message really is on the server after a move, when the screen has moved on. */
const landed = new Map<string, number>();

function revert(job: Job): void {
  if (job.kind === "flag") return setFlags(job.ids, { [job.flag]: !job.on });
  const to = localPath(job.acc, job.to);
  for (const id of job.ids) relocate(id, to, job.from, job.uids?.[id] ?? 0);
  nudge(job.acc, job.from);
}

export const retryNow = (): void => {
  for (const acc of queues.keys()) {
    retry.delete(acc);
    void drain(acc);
  }
};
export const waiting = (): number => [...queues.values()].reduce((n, q) => n + q.length, 0);

/* Undo */

type Undoable = { label: string; undo: () => void; at: number };
const history: Undoable[] = [];

export function remember(label: string, undo: () => void, ms = 5000): void {
  let used = false;
  const entry: Undoable = {
    label, at: Date.now(),
    undo: () => {
      if (used) return;
      used = true;
      const i = history.indexOf(entry);
      if (i >= 0) history.splice(i, 1);
      undo();
    },
  };
  history.push(entry);
  if (history.length > 50) history.shift();
  toast(label, { undo: entry.undo, ms });
}

/** Do something, and get back how to undo just that, however much happens in between. */
export function undoable(run: () => void): (() => void) | null {
  const before = new Set(history);
  run();
  const mine = history.filter((h) => !before.has(h));
  return mine.length ? () => mine.reverse().forEach((h) => h.undo()) : null;
}

export function undoLast(): void {
  const last = history.at(-1);
  if (!last) return void toast("Nothing to undo");
  last.undo();
  ui.set({ toasts: [] });
}
export const clearHistory = (): void => void (history.length = 0);

/* Moving */

function moveMessages(msgs: Msg[], from: (m: Msg) => string | null, to: Role | string): () => void {
  const groups = new Map<string, { acc: string; from: string; ids: string[] }>();
  for (const m of msgs) {
    const path = from(m);
    const dest = localPath(m.acc, to);
    if (!path || path === dest) continue;
    const key = `${m.acc}|${path}`;
    const g = groups.get(key) ?? { acc: m.acc, from: path, ids: [] };
    g.ids.push(m.id);
    groups.set(key, g);
  }
  const undo: (() => void)[] = [];
  for (const g of groups.values()) {
    const job: Job = { id: newId(), acc: g.acc, kind: "move", ids: g.ids, from: g.from, to, uids: {} };
    const dest = localPath(g.acc, to);
    const had = new Set<string>();
    hold(g.ids);
    for (const id of g.ids) {
      const m = message(id)!;
      const uid = m.at[g.from] || landed.get(`${id}|${g.from}`);
      if (uid) job.uids[id] = uid;
      if (dest && m.at[dest] !== undefined) had.add(id);
      relocate(id, g.from, dest);
    }
    enqueue(job);
    undo.push(() => {
      // The folder may have been made by this very move, and be known only now.
      const there = dest ?? localPath(g.acc, to);
      const back: Job = { id: newId(), acc: g.acc, kind: "move", ids: g.ids, from: there ?? String(to), to: g.from, uids: {} };
      hold(g.ids);
      for (const id of g.ids) {
        // The server may have moved it already. Its number there is needed to fetch it back.
        const uid = there && message(id)?.at[there];
        if (uid) back.uids[id] = uid;
        relocate(id, had.has(id) ? null : there, g.from);
      }
      enqueue(back);
    });
  }
  return () => undo.reverse().forEach((fn) => fn());
}

const messagesOf = (ids: string[]): Msg[] => [...new Set(ids.flatMap((id) => thread(id)?.msgs ?? []))];
const some = (n: number, one: string) => (n === 1 ? one : `${n} conversations ${one.toLowerCase()}`);

/** The folder a conversation is being taken out of: the inbox when it is there, else wherever it is. */
const homeOf = (m: Msg): string | null => {
  const inbox = folderByRole(m.acc, "inbox")?.path ?? "INBOX";
  if (m.at[inbox] !== undefined) return inbox;
  return Object.keys(m.at)[0] ?? null;
};
const inInbox = (m: Msg): string | null => {
  const inbox = folderByRole(m.acc, "inbox")?.path ?? "INBOX";
  return m.at[inbox] !== undefined ? inbox : null;
};

export function markDone(ids: string[]): void {
  const msgs = messagesOf(ids).filter(inInbox);
  if (!msgs.length) return;
  const undo = moveMessages(msgs, inInbox, "archive");
  remember(some(ids.length, "Marked done"), undo);
}

export function returnToInbox(ids: string[]): void {
  dropReminders(ids);
  const undo = moveMessages(messagesOf(ids).filter((m) => !inInbox(m) && !m.draft && !isOnlySent(m)), homeOf, "inbox");
  remember(some(ids.length, "Moved to inbox"), undo);
}
const isOnlySent = (m: Msg): boolean => Object.keys(m.at).every((p) => p === folderByRole(m.acc, "sent")?.path);

export function trash(ids: string[]): void {
  const undo = moveMessages(messagesOf(ids), homeOf, "trash");
  remember(some(ids.length, "Moved to Trash"), undo);
}

export function spam(ids: string[]): void {
  const undo = moveMessages(messagesOf(ids).filter((m) => !isOnlySent(m)), homeOf, "junk");
  remember(some(ids.length, "Reported as spam"), undo);
}

export function moveTo(ids: string[], path: string, name: string): void {
  const undo = moveMessages(messagesOf(ids).filter((m) => !isOnlySent(m)), homeOf, path);
  remember(`Moved to ${name}`, undo);
}

/* Flags */

function flag(msgs: Msg[], name: "seen" | "starred" | "answered", on: boolean): void {
  const groups = new Map<string, string[]>();
  for (const m of msgs) if (m[name] !== on) groups.set(m.acc, [...(groups.get(m.acc) ?? []), m.id]);
  for (const [acc, ids] of groups) {
    hold(ids);
    setFlags(ids, { [name]: on });
    enqueue({ id: newId(), acc, kind: "flag", ids, flag: name, on });
  }
}

export const markRead = (ids: string[]): void => flag(messagesOf(ids), "seen", true);
/** Everything in a folder or account at once. Easy to do by accident, so it can be undone. */
export function markAllRead(ids: string[]): void {
  const msgs = messagesOf(ids).filter((m) => !m.seen);
  if (!msgs.length) return void toast("Everything is read already");
  flag(msgs, "seen", true);
  remember(ids.length === 1 ? "Marked read" : `${ids.length} conversations marked read`, () => flag(msgs.map((m) => message(m.id)).filter((m): m is Msg => !!m), "seen", false));
}
export function toggleRead(ids: string[]): void {
  const unread = ids.some((id) => thread(id)?.unread);
  if (unread) flag(messagesOf(ids), "seen", true);
  // Unread means "come back to the newest one", not the whole history.
  else flag(ids.map((id) => thread(id)?.inbound ?? thread(id)?.last).filter((m): m is Msg => !!m), "seen", false);
}
export function toggleStar(ids: string[]): void {
  const all = ids.every((id) => thread(id)?.starred);
  if (all) flag(messagesOf(ids), "starred", false);
  else flag(ids.map((id) => thread(id)?.last).filter((m): m is Msg => !!m), "starred", true);
}
/** One flag for many conversations, whatever it was on each of them, with a way back. */
export function setStar(ids: string[], on: boolean): void {
  const msgs = on ? ids.map((id) => thread(id)).filter((t) => !!t && !t.starred).map((t) => t!.last) : messagesOf(ids).filter((m) => m.starred);
  if (!msgs.length) return;
  flag(msgs, "starred", on);
  remember(some(ids.length, on ? "Starred" : "Star removed"), () => flag(msgs.map((m) => message(m.id)).filter((m): m is Msg => !!m), "starred", !on));
}
export function setUnread(ids: string[]): void {
  const msgs = ids.map((id) => thread(id)).filter((t) => !!t && !t.unread).map((t) => t!.inbound ?? t!.last);
  if (!msgs.length) return;
  flag(msgs, "seen", false);
  remember(some(ids.length, "Marked unread"), () => flag(msgs.map((m) => message(m.id)).filter((m): m is Msg => !!m), "seen", true));
}
export const markAnswered = (m: Msg): void => flag([m], "answered", true);

/* Reminders */

function dropReminders(ids: string[]): void {
  const mids = new Set(messagesOf(ids).map((m) => m.id));
  if (!vault().reminders.some((r) => mids.has(`${r.accountId}|${r.mid}`))) return;
  update((v) => {
    for (const r of v.reminders) if (mids.has(`${r.accountId}|${r.mid}`)) v.gone[r.id] = Date.now();
    v.reminders = v.reminders.filter((r) => !v.gone[r.id]);
  });
}

export function remind(ids: string[], date: Date, ifNoReply: boolean): void {
  remember(`${ifNoReply ? "Back if no reply by" : "Back"} ${fullDate(date.getTime())}`, park(ids, date, ifNoReply));
}

/** Out of the inbox until then. Returns how to undo it. */
function park(ids: string[], date: Date, ifNoReply: boolean): () => void {
  const added: string[] = [];
  dropReminders(ids);
  update((v) => {
    for (const id of ids) {
      const last = thread(id)?.last;
      if (!last) continue;
      const rid = newId("r");
      added.push(rid);
      v.reminders.push({ id: rid, accountId: last.acc, mid: last.mid, subject: last.subject, until: date.getTime(), ifNoReply, t: Date.now() });
    }
  });
  const undo = moveMessages(messagesOf(ids).filter(inInbox), inInbox, "archive");
  return () => {
    update((v) => {
      for (const id of added) v.gone[id] = Date.now();
      v.reminders = v.reminders.filter((r) => !added.includes(r.id));
    });
    undo();
  };
}

/** What automations do: the same changes, without a note in the corner each time. */
export const silently = {
  read: (ids: string[]): void => flag(messagesOf(ids), "seen", true),
  star: (ids: string[]): void => flag(ids.map((id) => thread(id)?.last).filter((m): m is Msg => !!m), "starred", true),
  done: (ids: string[]): void => void moveMessages(messagesOf(ids).filter(inInbox), inInbox, "archive"),
  trash: (ids: string[]): void => void moveMessages(messagesOf(ids).filter(inInbox), inInbox, "trash"),
  remind: (ids: string[], date: Date): void => void park(ids, date, false),
};

/** Bring back whatever is due. Run by the sync loop on every device; doing it twice changes nothing. */
export function wakeReminders(): string[] {
  const now = Date.now();
  const due = vault().reminders.filter((r) => r.until <= now);
  if (!due.length) return [];
  const back: string[] = [];
  const clear: string[] = [];
  for (const r of due) {
    const m = findByMid(r.accountId, r.mid);
    if (!m) {
      // Not on this device yet. Give sync a week to bring it before letting go.
      if (now - r.until > 7 * 86_400_000) clear.push(r.id);
      continue;
    }
    clear.push(r.id);
    const t = thread(m.tid);
    const replied = !!t && t.msgs.some((x) => x.date > r.t && x === t.inbound);
    if (r.ifNoReply && replied) continue;
    back.push(m.tid);
  }
  for (const id of back) {
    const t = thread(id);
    if (!t) continue;
    const target = t.inbound ?? t.last;
    if (!inInbox(target)) moveMessages([target], homeOf, "inbox");
    flag([target], "seen", false);
  }
  if (clear.length) {
    update((v) => {
      for (const id of clear) v.gone[id] = now;
      v.reminders = v.reminders.filter((r) => !clear.includes(r.id));
    });
  }
  return back;
}

/* Senders */

export function sortSender(email: string, cat: Category): void {
  const id = email.toLowerCase();
  const before = vault().rules.find((r) => r.id === id);
  const apply = (next: Category | null) => {
    update((v) => {
      v.rules = v.rules.filter((r) => r.id !== id);
      if (next) v.rules.push({ id, ...(next === "promo" ? { cat: "news", promo: true } : next === "money" || next === "social" ? { cat: "other", tab: next } : { cat: next }), t: Date.now() });
      else v.gone[id] = Date.now();
    });
    refreshRules();
  };
  apply(cat);
  remember(`${email} now goes to ${tabName(cat)}`, () => apply(before ? (before.tab ?? (before.promo ? "promo" : before.cat)) : null));
}

export async function unsubscribe(id: string): Promise<void> {
  const t = thread(id);
  const m = t && [...t.msgs].reverse().find((x) => x.unsub);
  if (!m?.unsub) return void toast("This sender gives no way to unsubscribe");
  const { http, mail, oneClick } = m.unsub;
  const name = m.from.name || m.from.email;
  try {
    if (http && oneClick) {
      const res = await api.mail.unsubscribe(http);
      if (!res.ok) throw new Error();
    } else if (mail) {
      const account = vault().accounts.find((a) => a.id === m.acc)!;
      const [to, query] = mail.split("?");
      const params = new URLSearchParams(query);
      await api.mail.send(
        account,
        { from: { name: account.name, email: account.email }, to: [{ name: "", email: decodeURIComponent(to) }], cc: [], bcc: [], subject: params.get("subject") || "unsubscribe", html: "", text: params.get("body") || "unsubscribe", attachments: [] },
        false,
      );
    } else if (http) {
      window.open(http, "_blank", "noopener,noreferrer");
      return void toast(`Finish unsubscribing on ${new URL(http).hostname}`);
    }
    markDone([id]);
    toast(`Unsubscribed from ${name}`);
  } catch {
    if (http) {
      window.open(http, "_blank", "noopener,noreferrer");
      toast(`Finish unsubscribing on ${new URL(http).hostname}`);
    } else toast(`Could not unsubscribe from ${name}`, { tone: "error" });
  }
}
