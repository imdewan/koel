import { type Account, newId, type Address, type Outgoing, type Scheduled } from "../../shared/types.ts";
import { escapeHtml } from "../../shared/markdown.ts";
import { providerById } from "../../shared/providers.ts";
import { CLAIM_LIFE } from "../../shared/vault.ts";
import { openJson, sealJson } from "../../shared/crypto.ts";
import { markAnswered } from "./actions.ts";
import { api, ApiError } from "./api.ts";
import * as idb from "./idb.ts";
import { bodyNow, findByMid, folderByRole, message, type Msg, remove, saveBody, thread, upsert } from "./mailbox.ts";
import { cacheKey, commit, session, update, vault } from "./session.ts";
import { createStore } from "./store.ts";
import { cleanFragment } from "./sanitize.ts";
import { ensureBodies, nudge } from "./sync.ts";
import { dismiss, toast, ui } from "./ui.ts";
import { fullDate } from "./when.ts";

/* Drafts */

export type DraftFile = { id: string; name: string; type: string; size: number; data: string };
export type Draft = {
  id: string;
  accountId: string;
  mode: "new" | "reply" | "replyAll" | "forward";
  /** Conversation this belongs to, so it opens in place. */
  threadId: string | null;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  html: string;
  /** Earlier message, kept apart from what is being written. */
  quote: string;
  inReplyTo?: string;
  references?: string[];
  files: DraftFile[];
  /** The copy in the account's Drafts folder, replaced on each save. */
  remote?: { path: string; uid: number };
  sourceId?: string;
  /** Bring the conversation back at this moment if nobody has answered. */
  remindAt?: number;
  touched: boolean;
  t: number;
};

export const compose = createStore<{ drafts: Record<string, Draft>; active: string | null }>({ drafts: {}, active: null });

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function persistDrafts(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void saveDrafts(), 300);
}
export async function saveDrafts(): Promise<void> {
  clearTimeout(saveTimer);
  if (session.get().demo) return;
  try {
    const keep = Object.values(compose.get().drafts).filter((d) => d.touched);
    await idb.put("meta", "drafts", keep.length ? await sealJson(cacheKey(), keep) : undefined);
  } catch {
    // Locked while saving.
  }
}

export async function loadDrafts(): Promise<void> {
  compose.set({ drafts: {}, active: null });
  outbox.clear();
  stored.clear();
  if (session.get().demo) return;
  const key = cacheKey();
  const [drafts, pending] = await idb.getMany<string>("meta", ["drafts", "outbox"]).catch(() => []);
  if (drafts) {
    const list = await openJson<Draft[]>(key, drafts).catch(() => []);
    compose.set({ drafts: Object.fromEntries(list.map((d) => [d.id, d])) });
  }
  if (pending) for (const item of await openJson<Pending[]>(key, pending).catch(() => [])) {
    outbox.set(item.id, { ...item, at: Math.max(item.at, Date.now() + 3000) });
    stored.add(item.id);
  }
}

const re = (s: string, prefix: "Re" | "Fwd") => (new RegExp(`^${prefix === "Re" ? "re" : "fwd?"}:`, "i").test(s) ? s : `${prefix}: ${s}`);

const signatureOf = (accountId: string): string => {
  const sig = vault().accounts.find((a) => a.id === accountId)?.signature;
  return sig ? `<div><br></div><div class="signature">${escapeHtml(sig).replace(/\n/g, "<br>")}</div>` : "";
};

function put(d: Draft): Draft {
  compose.set((s) => ({ drafts: { ...s.drafts, [d.id]: d }, active: d.id }));
  return d;
}

export function patchDraft(id: string, change: Partial<Draft>): void {
  const d = compose.get().drafts[id];
  if (!d) return;
  compose.set((s) => ({ drafts: { ...s.drafts, [id]: { ...d, ...change, touched: change.touched ?? true, t: Date.now() } } }));
  persistDrafts();
}

export function newMessage(seed: Partial<Draft> = {}): Draft {
  const { profileId, accountId } = ui.get();
  const accounts = vault().accounts;
  const account = accounts.find((a) => a.id === (seed.accountId ?? accountId)) ?? accounts.find((a) => a.profileId === profileId) ?? accounts[0];
  return put({
    id: newId("d"), accountId: account.id, mode: "new", threadId: null, to: [], cc: [], bcc: [], subject: "", html: signatureOf(account.id), quote: "", files: [], touched: false, t: Date.now(), ...seed,
  });
}

function quoteOf(m: Msg, forward: boolean): string {
  const body = bodyNow(m.id);
  const inner = body?.html ? cleanFragment(body.html) : escapeHtml(body?.text ?? m.snippet).replace(/\n/g, "<br>");
  const who = m.from.name ? `${escapeHtml(m.from.name)} &lt;${escapeHtml(m.from.email)}&gt;` : escapeHtml(m.from.email);
  if (forward) {
    const list = (x: Address[]) => x.map((a) => escapeHtml(a.name ? `${a.name} <${a.email}>` : a.email)).join(", ");
    return `<div class="koel_quote">---------- Forwarded message ----------<br>From: ${who}<br>Date: ${fullDate(m.date)}<br>Subject: ${escapeHtml(m.subject)}<br>To: ${list(m.to)}<br><br>${inner}</div>`;
  }
  return `<div class="koel_quote">On ${fullDate(m.date)}, ${who} wrote:<blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${inner}</blockquote></div>`;
}

export function reply(threadId: string, mode: "reply" | "replyAll" | "forward", messageId?: string): Draft | null {
  const t = thread(threadId);
  if (!t) return null;
  const m = (messageId ? message(messageId) : null) ?? t.msgs.findLast((x) => !x.draft) ?? t.last;
  const open = Object.values(compose.get().drafts).find((d) => !!d.threadId && thread(d.threadId) === t && d.sourceId === m.id && d.mode === mode);
  if (open) {
    compose.set({ active: open.id });
    return open;
  }
  const v = vault();
  const own = new Set(v.accounts.flatMap((a) => [a.email.toLowerCase(), a.auth.user.toLowerCase()]));
  const fromMe = own.has(m.from.email.toLowerCase());
  const to = mode === "forward" ? [] : fromMe ? m.to : (m.replyTo ?? [m.from]);
  const taken = new Set([...own, ...to.map((a) => a.email.toLowerCase())]);
  const cc = mode === "replyAll" ? [...m.to, ...m.cc].filter((a) => !taken.has(a.email.toLowerCase()) && taken.add(a.email.toLowerCase())) : [];
  const d = put({
    id: newId("d"), accountId: m.acc, mode, threadId: mode === "forward" ? null : threadId, to, cc, bcc: [],
    subject: re(m.subject, mode === "forward" ? "Fwd" : "Re"), html: signatureOf(m.acc), quote: quoteOf(m, mode === "forward"),
    ...(m.mid.startsWith("~") || mode === "forward" ? {} : { inReplyTo: m.mid, references: [...m.refs, m.mid].slice(-20) }),
    files: [], sourceId: m.id, touched: false, t: Date.now(),
  });
  // The quote needs the whole message, which may still be on its way.
  if (!bodyNow(m.id)) void ensureBodies([m]).then(() => compose.get().drafts[d.id] && compose.set((s) => ({ drafts: { ...s.drafts, [d.id]: { ...s.drafts[d.id], quote: quoteOf(m, mode === "forward") } } }))).catch(() => {});
  if (mode === "forward") void attachOriginals(d.id, m);
  return d;
}

/** Leave an answer in Drafts for the person to check, without opening anything. */
export async function draftReply(threadId: string, text: string): Promise<void> {
  const m = thread(threadId)?.inbound;
  if (!m) return;
  const before = compose.get().active;
  const d = reply(threadId, "reply", m.id);
  if (!d) return;
  compose.set({ active: before });
  await ensureBodies([m]).catch(() => {});
  patchDraft(d.id, { html: `${text.split("\n").map((l) => `<div>${escapeHtml(l) || "<br>"}</div>`).join("")}${d.html}`, quote: quoteOf(m, false), touched: true });
  await saveRemote(d.id);
}

async function attachOriginals(id: string, m: Msg): Promise<void> {
  try {
    await ensureBodies([m]);
    const account = vault().accounts.find((a) => a.id === m.acc)!;
    const [path, uid] = Object.entries(m.at).find(([, u]) => u) ?? [];
    if (!path || !uid) return;
    for (const f of bodyNow(m.id)?.attachments.filter((a) => !a.inline) ?? []) {
      const blob = await api.mail.part(account, path, uid, f.part);
      await addFiles(id, [new File([blob], f.name, { type: f.type })]);
    }
  } catch {
    toast("The original attachments could not be added", { tone: "error" });
  }
}

/** Open a draft that lives in the Drafts folder, written here, elsewhere, or by an agent. */
export async function openDraft(m: Msg): Promise<void> {
  const open = Object.values(compose.get().drafts).find((d) => d.sourceId === m.id && d.remote);
  if (open) return compose.set({ active: open.id });
  await ensureBodies([m]);
  const body = bodyNow(m.id);
  const [path, uid] = Object.entries(m.at).find(([, u]) => u) ?? [];
  const html = body?.html ?? `<div>${escapeHtml(body?.text ?? "").replace(/\n/g, "<br>")}</div>`;
  const cut = html.search(/<div class="(koel_quote|gmail_quote)/);
  const t = thread(m.tid);
  put({
    id: newId("d"), accountId: m.acc, mode: m.refs.length ? "reply" : "new", threadId: t && t.msgs.some((x) => !x.draft) ? m.tid : null, to: m.to, cc: m.cc, bcc: [], subject: m.subject,
    html: cut >= 0 ? html.slice(0, cut) : html, quote: cut >= 0 ? html.slice(cut) : "",
    ...(m.refs.length ? { inReplyTo: m.refs.at(-1), references: m.refs } : {}), files: [], ...(path && uid ? { remote: { path, uid } } : {}), sourceId: m.id, touched: false, t: Date.now(),
  });
  for (const f of body?.attachments.filter((a) => !a.inline) ?? []) {
    const account = vault().accounts.find((a) => a.id === m.acc)!;
    if (path && uid) await addFiles(compose.get().active!, [new File([await api.mail.part(account, path, uid, f.part)], f.name, { type: f.type })]);
  }
}

export async function addFiles(id: string, files: File[]): Promise<void> {
  const limit = api.config?.maxAttachmentBytes ?? 25 * 1024 * 1024;
  const have = compose.get().drafts[id]?.files.reduce((n, f) => n + f.size, 0) ?? 0;
  if (have + files.reduce((n, f) => n + f.size, 0) > limit) {
    toast(`Attachments can total ${Math.floor(limit / 1048576)} MB here`, { tone: "error" });
    return;
  }
  const added = await Promise.all(
    files.map(async (f): Promise<DraftFile> => {
      const url = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(f);
      });
      return { id: newId("f"), name: f.name, type: f.type || "application/octet-stream", size: f.size, data: url.slice(url.indexOf(",") + 1) };
    }),
  );
  const d = compose.get().drafts[id];
  if (d) patchDraft(id, { files: [...d.files, ...added] });
}

export function discardDraft(id: string): void {
  const d = compose.get().drafts[id];
  if (!d) return;
  compose.set((s) => {
    const { [id]: _gone, ...rest } = s.drafts;
    return { drafts: rest, active: s.active === id ? null : s.active };
  });
  persistDrafts();
  const m = d.remote && d.sourceId ? message(d.sourceId) : undefined;
  if (d.remote) void dropRemote(d);
  if (m?.draft) remove(m);
  if (d.touched) toast("Draft discarded", { undo: () => put({ ...d, remote: undefined }) });
}

async function dropRemote(d: Draft): Promise<void> {
  const account = vault().accounts.find((a) => a.id === d.accountId);
  if (!account || !d.remote) return;
  await api.mail.ops(account, [{ op: "delete", path: d.remote.path, uids: [d.remote.uid] }]).catch(() => {});
  nudge(d.accountId, d.remote.path);
}

/** Close the editor. Anything written is kept, here and in the account's Drafts folder. */
export function closeDraft(id: string): void {
  const d = compose.get().drafts[id];
  compose.set((s) => ({ active: s.active === id ? null : s.active }));
  if (!d) return;
  if (!d.touched) {
    compose.set((s) => {
      const { [id]: _gone, ...rest } = s.drafts;
      return { drafts: rest };
    });
    return;
  }
  void saveRemote(id);
}

/** Left open when Koel was quit, so they never got to the Drafts folder, where somebody would look for them. */
export function putAwayDrafts(): void {
  const { drafts, active } = compose.get();
  for (const d of Object.values(drafts)) if (d.touched && !d.remote && d.id !== active) void saveRemote(d.id);
}

async function saveRemote(id: string): Promise<void> {
  const d = compose.get().drafts[id];
  const account = vault().accounts.find((a) => a.id === d?.accountId);
  if (!d || !account) return;
  try {
    const saved = await api.mail.draft(account, toOutgoing(d), d.remote);
    const now = compose.get().drafts[id];
    if (now && saved.uid) compose.set((s) => ({ drafts: { ...s.drafts, [id]: { ...now, remote: { path: saved.path, uid: saved.uid! }, sourceId: `${account.id}|${saved.messageId}` } } }));
    persistDrafts();
    nudge(account.id, saved.path);
  } catch {
    // Still saved on this device. The next close tries again.
  }
}

/* Sending */

export const htmlToPlain = (html: string): string => {
  const doc = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|blockquote|h\d)>/gi, "\n</$1>"), "text/html");
  doc.querySelectorAll("li").forEach((li) => li.prepend("- "));
  doc.querySelectorAll("style,script").forEach((x) => x.remove());
  return (doc.body.textContent ?? "").replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
};

export function toOutgoing(d: Draft): Outgoing {
  const account = vault().accounts.find((a) => a.id === d.accountId)!;
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:14px;line-height:1.5">${d.html}</div>${d.quote ? `<br>${d.quote}` : ""}`;
  const quoted = d.quote ? `\n\n${htmlToPlain(d.quote).split("\n").map((l, i) => (i === 0 || d.mode === "forward" ? l : `> ${l}`)).join("\n")}` : "";
  return {
    from: { name: account.name, email: account.email }, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, html, text: htmlToPlain(d.html) + quoted,
    inReplyTo: d.inReplyTo, references: d.references, attachments: d.files.map(({ name, type, size, data }) => ({ name, type, size, data })),
  };
}

type Pending = { id: string; accountId: string; message: Outgoing; at: number; draft: Draft; tries: number };
const outbox = new Map<string, Pending>();
const sending = new Set<string>();
/** Known to be on disk. If one of these is gone from there, another tab has sent it or taken it back. */
const stored = new Set<string>();

/** Only one tab at a time. The others wait, or with `now` get null. */
async function alone<T>(name: string, run: () => Promise<T>, now = false): Promise<T | null> {
  if (!navigator.locks) return run();
  return navigator.locks.request(`koel:${name}`, { ifAvailable: now }, async (lock) => (lock ? run() : null));
}

const readOutbox = async (): Promise<Pending[]> => {
  const kept = await idb.get<string>("meta", "outbox");
  return kept ? openJson<Pending[]>(cacheKey(), kept) : [];
};

/** The list on disk is shared by every open tab, so each writes only its own change to it. */
let writing: Promise<unknown> = Promise.resolve();
function onDisk(change: (list: Map<string, Pending>) => void): Promise<unknown> {
  if (session.get().demo) return writing;
  writing = writing.then(() => alone("outbox", async () => {
    const list = new Map((await readOutbox().catch((): Pending[] => [])).map((p) => [p.id, p]));
    change(list);
    await idb.put("meta", "outbox", list.size ? await sealJson(cacheKey(), [...list.values()]) : undefined);
    for (const id of outbox.keys()) if (list.has(id)) stored.add(id);
  })).catch(() => {
    // Locked while saving.
  });
  return writing;
}
const keep = (item: Pending) => onDisk((list) => list.set(item.id, item));
const drop = (id: string) => {
  outbox.delete(id);
  return onDisk((list) => list.delete(id));
};

/** Send after the undo window. The message is safe on disk from the moment this is called. */
export function send(d: Draft): void {
  const seconds = vault().settings.undoSeconds;
  const messageId = `${crypto.randomUUID()}@${vault().accounts.find((a) => a.id === d.accountId)?.email.split("@")[1] ?? "koel.local"}`;
  const item: Pending = { id: d.id, accountId: d.accountId, message: { ...toOutgoing(d), messageId }, at: Date.now() + seconds * 1000, draft: d, tries: 0 };
  outbox.set(item.id, item);
  stored.delete(item.id);
  void keep(item);
  compose.set((s) => {
    const { [d.id]: _gone, ...rest } = s.drafts;
    return { drafts: rest, active: s.active === d.id ? null : s.active };
  });
  persistDrafts();
  if (seconds > 0) {
    const undo = () => {
      if (sending.has(item.id)) return void toast("Too late to undo. It is already on its way.");
      if (!outbox.has(item.id)) return;
      void drop(item.id);
      dismiss(note);
      if (d.threadId) ui.set({ open: d.threadId, focus: d.threadId });
      put(d);
    };
    const note = toast("Sending", { undo, ms: seconds * 1000 });
    lastSend = undo;
  }
  setTimeout(() => void runOutbox(), seconds * 1000 + 20);
}
let lastSend: (() => void) | null = null;
export const undoSend = (): boolean => {
  if (!lastSend || !outbox.size) return false;
  lastSend();
  lastSend = null;
  return true;
};
export const outboxCount = (): number => outbox.size;

/** After this many answers that make no sense, a person should decide. */
const TRIES = 8;

export async function runOutbox(force = false): Promise<void> {
  for (const item of [...outbox.values()]) {
    if ((!force && item.at > Date.now()) || sending.has(item.id) || session.get().status !== "open") continue;
    const account = vault().accounts.find((a) => a.id === item.accountId);
    if (!account) {
      void drop(item.id);
      continue;
    }
    sending.add(item.id);
    try {
      await alone(`send:${item.id}`, () => sendOne(item, account), true);
    } finally {
      sending.delete(item.id);
    }
  }
}

async function sendOne(item: Pending, account: Account): Promise<void> {
  await writing;
  if (stored.has(item.id) && !(await readOutbox().catch(() => [item])).some((p) => p.id === item.id)) {
    outbox.delete(item.id);
    return;
  }
  try {
    const res = await api.mail.send(account, item.message, !providerById(account.provider)?.savesSent);
    await drop(item.id);
    afterSend(item, res.messageId);
    toast("Sent");
  } catch (err) {
    const e = err as ApiError;
    item.tries++;
    if (e.lost && (e.status === 0 || item.tries < TRIES)) {
      // Asking again is safe: the server knows the message by its id and never sends one twice.
      item.at = Date.now() + Math.min(60_000, 3000 * 2 ** item.tries);
      void keep(item);
      if (item.tries === 1 && e.status === 0) toast("You are offline. This will be sent when you are back.");
    } else {
      void drop(item.id);
      put(item.draft);
      toast(e.code === "unsure" ? e.message : e.lost && e.status !== 429 ? "The server did not say whether this went out. Look in Sent before you send it again." : `Not sent. ${e.message}`, { tone: "error", ms: 12_000 });
    }
  }
}

function afterSend(item: { accountId: string; message: Outgoing; draft?: Draft }, mid: string): void {
  const { message: m, accountId, draft } = item;
  // Show it in the conversation now. Sync will match it to the server's copy by its Message-ID.
  const sent = folderByRole(accountId, "sent")?.path;
  if (sent) {
    upsert(accountId, sent, [{
      uid: 0, mid, refs: m.references ?? [], from: m.from, to: m.to, cc: m.cc, subject: m.subject, date: Date.now(), seen: true, starred: false, answered: false, draft: false,
      snippet: m.text.slice(0, 160).replace(/\s+/g, " "), files: m.attachments.length, cat: "important", size: m.html.length,
      ...(draft?.sourceId && message(draft.sourceId)?.thrid ? { thrid: message(draft.sourceId)!.thrid } : {}),
    }]);
    const local = findByMid(accountId, mid);
    if (local) cacheSent(local.id, m);
    nudge(accountId, sent);
    // Mail to another of your own accounts should land there straight away, not at the next check.
    for (const a of vault().accounts) if (a.id !== accountId && [...m.to, ...m.cc, ...m.bcc].some((x) => x.email.toLowerCase() === a.email.toLowerCase())) setTimeout(() => nudge(a.id), 1500);
  }
  if (m.inReplyTo) {
    const source = findByMid(accountId, m.inReplyTo);
    if (source) markAnswered(source);
  }
  if (draft?.remindAt) {
    const until = draft.remindAt;
    update((v) => v.reminders.push({ id: newId("r"), accountId, mid, subject: m.subject, until, ifNoReply: true, t: Date.now() }));
  }
  if (draft?.remote) {
    const old = draft.sourceId ? message(draft.sourceId) : undefined;
    if (old?.draft) remove(old);
    void dropRemote(draft);
  }
}

function cacheSent(id: string, m: Outgoing): void {
  saveBody(id, { uid: 0, html: m.html, text: m.text, attachments: m.attachments.map((a, i) => ({ part: `x${i}`, name: a.name, type: a.type, size: a.size, inline: false })) });
}

/* Send later */

const device = newId("dev");

export function sendLater(d: Draft, date: Date): void {
  const id = newId("s");
  const messageId = `${crypto.randomUUID()}@${vault().accounts.find((a) => a.id === d.accountId)?.email.split("@")[1] ?? "koel.local"}`;
  update((v) => v.scheduled.push({ id, accountId: d.accountId, sendAt: date.getTime(), message: { ...toOutgoing(d), messageId }, t: Date.now() }));
  compose.set((s) => {
    const { [d.id]: _gone, ...rest } = s.drafts;
    return { drafts: rest, active: null };
  });
  persistDrafts();
  if (d.remote) void dropRemote(d);
  toast(`Will send ${fullDate(date.getTime())}`, {
    undo: () => {
      cancelScheduled(id);
      put({ ...d, remote: undefined });
    },
  });
}

export function cancelScheduled(id: string): void {
  update((v) => {
    v.gone[id] = Date.now();
    v.scheduled = v.scheduled.filter((s) => s.id !== id);
  });
}

let checking = false;
export async function runScheduled(): Promise<void> {
  if (checking || !navigator.onLine) return;
  // Ours again if saving the claim failed, or anyone's if whoever claimed it was closed before sending.
  const free = (s: Scheduled) => !s.claimedBy || s.claimedBy === device || Date.now() - (s.claimedAt ?? 0) > CLAIM_LIFE;
  const due = vault().scheduled.filter((s) => s.sendAt <= Date.now() && !s.error && free(s));
  if (!due.length) return;
  checking = true;
  try {
    for (const item of due) {
      const account = vault().accounts.find((a) => a.id === item.accountId);
      if (!account) continue;
      if (item.message.messageId && findByMid(account.id, item.message.messageId)) {
        // It is in Sent already: a device sent it and was closed before it could say so.
        cancelScheduled(item.id);
        continue;
      }
      // Claim it, save, and look again: only the device whose claim survived the merge may send.
      if (session.get().demo) update((v) => claim(v.scheduled, item.id));
      else await commit((v) => claim(v.scheduled, item.id));
      if (vault().scheduled.find((s) => s.id === item.id)?.claimedBy !== device) continue;
      try {
        const res = await api.mail.send(account, item.message, !providerById(account.provider)?.savesSent);
        cancelScheduled(item.id);
        afterSend(item, res.messageId);
        toast(`Sent "${item.message.subject || "No subject"}"`);
      } catch (err) {
        const e = err as ApiError;
        update((v) => {
          const s = v.scheduled.find((x) => x.id === item.id);
          if (!s) return;
          if (e.lost) delete s.claimedBy;
          else s.error = e.message;
          s.t = Date.now();
        });
      }
    }
  } catch {
    // Offline before the claim was saved. Nothing was sent; the next beat tries again.
  } finally {
    checking = false;
  }
}

function claim(list: { id: string; claimedBy?: string; claimedAt?: number; t: number }[], id: string): void {
  const s = list.find((x) => x.id === id);
  if (s) Object.assign(s, { claimedBy: device, claimedAt: Date.now(), t: Date.now() });
}
