import type { FetchMessageObject, FetchQueryObject, ImapFlow, ListResponse, MessageStructureObject, SearchObject } from "imapflow";
import { classify } from "../../shared/classify.ts";
import type {
  Address, AttachmentInfo, Body, Folder, FolderState, Header, MailAccess, MailOp, MailOpResult, Role, SyncRequest, SyncResult,
} from "../../shared/types.ts";
import { MailError, toMailError } from "./errors.ts";
import { type Lane, withClient } from "./pool.ts";
import { senderCheck } from "./authres.ts";
import { decodeCharset, decodeTransfer, makeSnippet, parseHeaders, passedAt, time } from "./text.ts";

/* Folders */

const ROLE_BY_USE: Record<string, Role> = {
  "\\Inbox": "inbox", "\\Archive": "archive", "\\All": "all", "\\Sent": "sent", "\\Drafts": "drafts", "\\Trash": "trash", "\\Junk": "junk",
};

function toFolders(list: ListResponse[]): Folder[] {
  const taken = new Set<Role>();
  const out: Folder[] = [];
  for (const box of list) {
    if (box.flags.has("\\Noselect") || box.flags.has("\\NonExistent")) continue;
    let role: Role | undefined = box.path.toUpperCase() === "INBOX" ? "inbox" : ROLE_BY_USE[box.specialUse ?? ""];
    if (role && taken.has(role)) role = undefined;
    if (role) taken.add(role);
    if (!role && box.path === "[Gmail]") continue;
    out.push({ path: box.path, name: box.name, ...(role ? { role } : {}) });
  }
  if (!taken.has("archive") && !taken.has("all")) {
    const named = out.find((f) => !f.role && /^(archive|archives|archived)$/i.test(f.name));
    if (named) named.role = "archive";
  }
  return out;
}

export function listFolders(access: MailAccess, lane: Lane = "sync"): Promise<Folder[]> {
  return withClient(access, lane, async (c) => toFolders(await c.list()));
}

async function resolvePath(c: ImapFlow, target: Role | string): Promise<string> {
  if (target.includes("/") && !["inbox"].includes(target)) return target;
  const roles: string[] = ["inbox", "archive", "all", "sent", "drafts", "trash", "junk"];
  if (!roles.includes(target)) return target;
  const folders = toFolders(await c.list());
  const found = folders.find((f) => f.role === target) ?? (target === "archive" ? folders.find((f) => f.role === "all") : undefined);
  if (found) return found.path;
  const name = { archive: "Archive", sent: "Sent", drafts: "Drafts", trash: "Trash", junk: "Junk" }[target as string];
  if (!name) throw new MailError("missing", `This account has no ${target} folder.`);
  return (await c.mailboxCreate(name)).path;
}

/* Headers */

const HEADER_FIELDS = ["references", "in-reply-to", "list-unsubscribe", "list-unsubscribe-post", "list-id", "precedence", "auto-submitted", "authentication-results"];

const HEADER_QUERY: FetchQueryObject = {
  uid: true, flags: true, envelope: true, internalDate: true, size: true, bodyStructure: true, threadId: true, headers: HEADER_FIELDS,
};

const addresses = (list: { name?: string; address?: string }[] | undefined): Address[] =>
  (list ?? []).filter((a) => a.address).map((a) => ({ name: (a.name ?? "").trim(), email: a.address!.trim() }));

type TextPart = { key: string; html: boolean; encoding: string; charset: string };

function walk(node: MessageStructureObject | undefined, visit: (n: MessageStructureObject) => void): void {
  if (!node) return;
  visit(node);
  if (node.type !== "message/rfc822") for (const child of node.childNodes ?? []) walk(child, visit);
}

function inspect(root: MessageStructureObject | undefined): { text?: TextPart; html?: TextPart; files: AttachmentInfo[] } {
  let text: TextPart | undefined;
  let html: TextPart | undefined;
  const files: AttachmentInfo[] = [];
  walk(root, (n) => {
    if (n.type.startsWith("multipart/")) return;
    const key = n.part ?? "1";
    const name = n.dispositionParameters?.filename ?? n.parameters?.name;
    const attached = n.disposition?.toLowerCase() === "attachment";
    if (!attached && (n.type === "text/plain" || n.type === "text/html") && !(name && n.disposition)) {
      const part = { key, html: n.type === "text/html", encoding: n.encoding ?? "", charset: n.parameters?.charset ?? "utf-8" };
      if (part.html) html ??= part;
      else text ??= part;
      return;
    }
    const encoded = n.encoding?.toLowerCase() === "base64";
    files.push({
      part: key,
      name: name ?? (n.type === "text/calendar" ? "invite.ics" : n.type === "message/rfc822" ? "message.eml" : n.type.replace("/", ".")),
      type: n.type,
      size: Math.round((n.size ?? 0) * (encoded ? 0.73 : 1)),
      ...(n.id ? { cid: n.id.replace(/^<|>$/g, "") } : {}),
      inline: !attached && !!n.id && n.type.startsWith("image/"),
    });
  });
  return { text, html, files };
}

function unsubscribe(h: Record<string, string>): Header["unsub"] {
  const raw = h["list-unsubscribe"];
  if (!raw) return undefined;
  const http = /<(https:\/\/[^>]+)>/i.exec(raw)?.[1];
  const mail = /<mailto:([^>]+)>/i.exec(raw)?.[1];
  if (!http && !mail) return undefined;
  return { ...(http ? { http } : {}), ...(mail ? { mail } : {}), oneClick: !!http && /one-click/i.test(h["list-unsubscribe-post"] ?? "") };
}

const ids = (raw = ""): string[] => (raw.match(/<[^<>\s]+>/g) ?? []).map((s) => s.slice(1, -1));

const dateOf = (m: FetchMessageObject): number => time(m.internalDate) || time(m.envelope?.date);

/** A few messages come without any date. The servers they passed wrote one down, and otherwise the mail next to them is about as old. */
async function findDates(c: ImapFlow, uids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  for await (const m of c.fetch(uids, { uid: true, headers: ["received", "delivery-date", "x-received"] }, { uid: true })) {
    const at = passedAt(m.headers?.toString("latin1"));
    if (at) out.set(m.uid, at);
  }
  for (const uid of uids.filter((u) => !out.has(u)).slice(0, 20)) {
    let near = Infinity;
    for await (const m of c.fetch(`${Math.max(1, uid - 50)}:${uid + 50}`, { uid: true, internalDate: true }, { uid: true })) {
      const at = time(m.internalDate);
      if (at && Math.abs(m.uid - uid) < near) { near = Math.abs(m.uid - uid); out.set(uid, at); }
    }
  }
  return out;
}

function toHeader(m: FetchMessageObject, snippet: string, files: number, host: string, found = 0): Header {
  const env = m.envelope ?? {};
  const h = parseHeaders(m.headers);
  const from = addresses(env.from)[0] ?? addresses(env.sender)[0] ?? { name: "", email: "" };
  const date = dateOf(m) || found;
  const mid = (env.messageId ?? "").trim().replace(/^<|>$/g, "") || `~${date}-${m.size ?? 0}-${from.email}`;
  const refs = [...new Set([...ids(h["references"]), ...ids(h["in-reply-to"])])].filter((r) => r !== mid).slice(-20);
  const subject = env.subject ?? "";
  const replyTo = addresses(env.replyTo).filter((a) => a.email.toLowerCase() !== from.email.toLowerCase());
  const unsub = unsubscribe(h);
  // Two people in From is a known way to show one name and prove another.
  const auth = (env.from?.length ?? 0) === 1 ? senderCheck(m.headers, host, from.email) : undefined;
  return {
    uid: m.uid,
    mid,
    ...(m.threadId ? { thrid: m.threadId } : {}),
    refs,
    from,
    to: addresses(env.to).slice(0, 50),
    cc: addresses(env.cc).slice(0, 50),
    ...(replyTo.length ? { replyTo } : {}),
    subject,
    date,
    seen: !!m.flags?.has("\\Seen"),
    starred: !!m.flags?.has("\\Flagged"),
    answered: !!m.flags?.has("\\Answered"),
    draft: !!m.flags?.has("\\Draft"),
    snippet,
    files,
    cat: classify({
      fromEmail: from.email,
      subject,
      listId: h["list-id"],
      listUnsubscribe: h["list-unsubscribe"],
      precedence: h["precedence"],
      autoSubmitted: h["auto-submitted"],
    }),
    ...(unsub ? { unsub } : {}),
    ...(auth ? { auth } : {}),
    size: m.size ?? 0,
  };
}

const SNIPPET_BYTES = 1536;
const LONG_LOOK = 48 * 1024;

/** Two round trips however many messages: headers and structure, then the first bytes of each text part. */
async function fetchHeaders(c: ImapFlow, range: string | number[], uid: boolean, max = Infinity): Promise<Header[]> {
  if (Array.isArray(range) && !range.length) return [];
  let messages = await c.fetchAll(range, HEADER_QUERY, { uid });
  if (messages.length > max) messages = messages.sort((a, b) => b.uid - a.uid).slice(0, max);
  const shape = new Map(messages.map((m) => [m.uid, inspect(m.bodyStructure)]));
  const snippets = new Map<number, string>();
  const look = async (parts: [number, TextPart][], bytes: number) => {
    const of = new Map(parts);
    const groups = new Map<string, number[]>();
    for (const [id, part] of parts) groups.set(part.key, [...(groups.get(part.key) ?? []), id]);
    await Promise.all(
      [...groups].map(async ([key, uids]) => {
        const query: FetchQueryObject = { uid: true, bodyParts: [{ key, start: 0, maxLength: bytes }] };
        for await (const m of c.fetch(uids, query, { uid: true })) {
          const part = of.get(m.uid);
          const data = m.bodyParts && [...m.bodyParts.values()][0];
          if (part && data) {
            const raw = decodeCharset(decodeTransfer(data, part.encoding, data.length >= bytes), part.charset);
            snippets.set(m.uid, makeSnippet(raw.replace(/\ufffd+$/, ""), part.html));
          }
        }
      }),
    );
  };
  await look([...shape].flatMap(([id, s]) => { const part = s.text ?? s.html; return part ? [[id, part] as [number, TextPart]] : []; }), SNIPPET_BYTES);
  // Newsletters often begin with pages of style rules, and some have a plain version with nothing in it. Those get a longer look.
  const blank = [...shape].flatMap(([id, s]) => (s.html && !snippets.get(id) ? [[id, s.html] as [number, TextPart]] : []));
  if (blank.length) await look(blank, LONG_LOOK);
  const lost = messages.filter((m) => !dateOf(m)).map((m) => m.uid);
  const dates = lost.length ? await findDates(c, lost) : null;
  return messages.map((m) => {
    const s = shape.get(m.uid)!;
    return toHeader(m, snippets.get(m.uid) ?? "", s.files.filter((f) => !f.inline).length, c.servername || c.host, dates?.get(m.uid));
  });
}

/* Sync */

const TOO_MANY_NEW = 1000;
/** How far back a quick look compares flags on a server that cannot say what changed. The thorough look, every few minutes, compares everything. */
const GLANCE = 500;

async function syncOne(c: ImapFlow, req: SyncRequest): Promise<SyncResult> {
  const warm = c.mailbox && c.mailbox.path === req.path;
  const lock = await c.getMailboxLock(req.path);
  try {
    // An already open mailbox keeps the counters from when it was opened. Ask again, or new mail is missed.
    if (warm) await c.mailboxOpen(req.path);
    const box = c.mailbox;
    if (!box) throw new MailError("missing", `Could not open ${req.path}.`);
    const validity = String(box.uidValidity);
    const modseq = box.highestModseq ? String(box.highestModseq) : undefined;
    const top = Math.max(0, box.uidNext - 1);
    let state = req.state;
    let reset = !!state && state.validity !== validity;
    if (state && top - state.hi > TOO_MANY_NEW && box.exists - state.count > TOO_MANY_NEW) reset = true;
    if (reset) state = undefined;

    if (!state) {
      const added = box.exists ? await fetchHeaders(c, `${Math.max(1, box.exists - req.limit + 1)}:*`, false, req.limit) : [];
      const lo = added.reduce((n, h) => Math.min(n, h.uid), top + 1);
      return { path: req.path, reset, state: { validity, hi: top, lo, modseq, count: box.exists }, added, flags: [] };
    }

    const added = top > state.hi ? (await fetchHeaders(c, `${state.hi + 1}:*`, true)).filter((h) => h.uid > state.hi) : [];
    const flags: SyncResult["flags"] = [];
    if (state.hi >= state.lo) {
      const canDiff = !!modseq && !!state.modseq && !box.noModseq;
      const window = `${req.quick && !modseq ? Math.max(state.lo, state.hi - GLANCE + 1) : state.lo}:${state.hi}`;
      if (!canDiff || modseq !== state.modseq) {
        const options = canDiff ? { uid: true, changedSince: BigInt(state.modseq!) } : { uid: true };
        for await (const m of c.fetch(window, { uid: true, flags: true }, options)) {
          const f = m.flags ?? new Set<string>();
          flags.push([m.uid, f.has("\\Seen") ? 1 : 0, f.has("\\Flagged") ? 1 : 0, f.has("\\Answered") ? 1 : 0]);
        }
      }
    }
    let present: SyncResult["present"];
    if (box.exists !== state.count + added.length) {
      const uids = (await c.search({ uid: `${state.lo}:*` }, { uid: true })) || [];
      present = toRanges(uids);
    }
    return { path: req.path, reset: false, state: { validity, hi: top, lo: state.lo, modseq, count: box.exists }, added, flags, present };
  } finally {
    lock.release();
  }
}

export function toRanges(uids: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const u of [...uids].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && u <= last[1] + 1) last[1] = u;
    else out.push([u, u]);
  }
  return out;
}

export async function syncFolders(access: MailAccess, reqs: SyncRequest[], lane: Lane = "sync"): Promise<SyncResult[]> {
  return withClient(access, lane, async (c) => {
    const out: SyncResult[] = [];
    for (const req of reqs) {
      try {
        out.push(await syncOne(c, req));
      } catch (err) {
        if (!c.usable) throw err;
        const state: FolderState = req.state ?? { validity: "", hi: 0, lo: 1, count: 0 };
        out.push({ path: req.path, reset: false, state, added: [], flags: [], error: toMailError(err, access.imap.host).message });
      }
    }
    return out;
  });
}

/** The next page of older messages below the lowest UID held locally. */
export function olderHeaders(access: MailAccess, path: string, before: number, limit: number): Promise<{ headers: Header[]; done: boolean }> {
  return withClient(access, "sync", async (c) => {
    const lock = await c.getMailboxLock(path);
    try {
      if (before <= 1) return { headers: [], done: true };
      // Looks a stretch back at a time. Asking for everything older would list a whole large mailbox again for every page.
      let uids: number[] = [];
      let from = before;
      for (let reach = limit * 4; from > 1 && uids.length <= limit; reach *= 8) {
        const to = from - 1;
        from = Math.max(1, to - reach + 1);
        uids = [...((await c.search({ uid: `${from}:${to}` }, { uid: true })) || []), ...uids];
      }
      const page = uids.sort((a, b) => a - b).slice(-limit);
      return { headers: await fetchHeaders(c, page, true), done: uids.length <= limit };
    } finally {
      lock.release();
    }
  });
}

export function headersByUid(access: MailAccess, path: string, uids: number[], lane: Lane = "live"): Promise<Header[]> {
  return withClient(access, lane, async (c) => {
    const lock = await c.getMailboxLock(path);
    try {
      return await fetchHeaders(c, uids, true);
    } finally {
      lock.release();
    }
  });
}

/* Bodies */

const MAX_TEXT = 4 * 1024 * 1024;

export function fetchBodies(access: MailAccess, path: string, uids: number[], lane: Lane = "live"): Promise<Body[]> {
  return withClient(access, lane, async (c) => {
    const lock = await c.getMailboxLock(path);
    try {
      const shapes = new Map<number, ReturnType<typeof inspect>>();
      for await (const m of c.fetch(uids, { uid: true, bodyStructure: true }, { uid: true })) shapes.set(m.uid, inspect(m.bodyStructure));
      const groups = new Map<string, number[]>();
      for (const [uid, s] of shapes) {
        const keys = [s.html?.key, s.text?.key].filter(Boolean).join(",");
        if (keys) groups.set(keys, [...(groups.get(keys) ?? []), uid]);
      }
      const bodies = new Map<number, Body>();
      for (const [uid, s] of shapes) bodies.set(uid, { uid, attachments: s.files });
      await Promise.all(
        [...groups].map(async ([keys, group]) => {
          const bodyParts = keys.split(",").map((key) => ({ key, start: 0, maxLength: MAX_TEXT }));
          for await (const m of c.fetch(group, { uid: true, bodyParts }, { uid: true })) {
            const s = shapes.get(m.uid)!;
            const body = bodies.get(m.uid)!;
            for (const [key, data] of m.bodyParts ?? []) {
              const part = [s.html, s.text].find((p) => p && p.key.toLowerCase() === key.toLowerCase().replace(/<.*$/, ""));
              if (!part || !data) continue;
              const value = decodeCharset(decodeTransfer(data, part.encoding, data.length >= MAX_TEXT), part.charset);
              if (part.html) body.html = value;
              else body.text = value;
            }
          }
        }),
      );
      return uids.map((u) => bodies.get(u)).filter((b): b is Body => !!b);
    } finally {
      lock.release();
    }
  });
}

export function fetchPart(access: MailAccess, path: string, uid: number, part: string): Promise<{ data: Buffer; type: string; name?: string }> {
  return withClient(access, "live", async (c) => {
    const lock = await c.getMailboxLock(path);
    try {
      const got = await c.download(String(uid), part, { uid: true });
      if (!("content" in got) || !got.content) throw new MailError("missing", "That attachment is no longer on the server.");
      const chunks: Buffer[] = [];
      for await (const chunk of got.content) chunks.push(chunk as Buffer);
      return { data: Buffer.concat(chunks), type: got.meta?.contentType ?? "application/octet-stream", name: got.meta?.filename };
    } finally {
      lock.release();
    }
  });
}

/* Changes */

export async function performOps(access: MailAccess, ops: MailOp[]): Promise<MailOpResult[]> {
  return withClient(access, "live", async (c) => {
    const out: MailOpResult[] = [];
    for (const op of ops) {
      try {
        const to = op.op === "move" ? await resolvePath(c, op.to) : undefined;
        const lock = await c.getMailboxLock(op.path);
        try {
          if (op.op === "move") {
            if (to === op.path) out.push({ ok: true, to });
            else {
              const res = await c.messageMove(op.uids, to!, { uid: true });
              out.push({ ok: !!res, to, uidMap: res && res.uidMap ? [...res.uidMap] : [], ...(res ? {} : { error: "The server did not move that." }) });
            }
          } else if (op.op === "flag") {
            if (op.add?.length) await c.messageFlagsAdd(op.uids, op.add, { uid: true, silent: true });
            if (op.remove?.length) await c.messageFlagsRemove(op.uids, op.remove, { uid: true, silent: true });
            out.push({ ok: true });
          } else {
            out.push({ ok: await c.messageDelete(op.uids, { uid: true }) });
          }
        } finally {
          lock.release();
        }
      } catch (err) {
        if (!c.usable) throw err;
        out.push({ ok: false, error: toMailError(err, access.imap.host).message });
      }
    }
    return out;
  });
}

export function appendMessage(access: MailAccess, target: Role | string, raw: Buffer, flags: string[]): Promise<{ path: string; uid?: number }> {
  return withClient(access, "live", async (c) => {
    const path = await resolvePath(c, target);
    const res = await c.append(path, raw, flags, new Date());
    return { path, ...(res && res.uid ? { uid: res.uid } : {}) };
  });
}

/* Search */

export type SearchTerms = {
  text?: string; from?: string; to?: string; subject?: string; after?: number; before?: number;
  unread?: boolean; starred?: boolean; attachment?: boolean;
};

const quote = (s: string) => `"${s.replace(/["\\]/g, " ")}"`;
const day = (t: number) => new Date(t).toISOString().slice(0, 10).replace(/-/g, "/");

function toQuery(t: SearchTerms, gmail: boolean): SearchObject {
  if (gmail) {
    const raw = [
      t.text, t.from && `from:${quote(t.from)}`, t.to && `to:${quote(t.to)}`, t.subject && `subject:${quote(t.subject)}`,
      t.after && `after:${day(t.after)}`, t.before && `before:${day(t.before)}`,
      t.unread && "is:unread", t.starred && "is:starred", t.attachment && "has:attachment",
    ].filter(Boolean).join(" ");
    return raw ? { gmraw: raw } : { all: true };
  }
  const q: SearchObject = {};
  if (t.text) q.text = t.text;
  if (t.from) q.from = t.from;
  if (t.to) q.to = t.to;
  if (t.subject) q.subject = t.subject;
  if (t.after) q.since = new Date(t.after);
  if (t.before) q.before = new Date(t.before);
  if (t.unread) q.seen = false;
  if (t.starred) q.flagged = true;
  return Object.keys(q).length ? q : { all: true };
}

export function searchMail(access: MailAccess, terms: SearchTerms, paths: string[], limit: number, lane: Lane = "live"): Promise<{ path: string; headers: Header[] }[]> {
  return withClient(access, lane, async (c) => {
    const gmail = c.capabilities.has("X-GM-EXT-1");
    let where = paths;
    if (!where.length) {
      const folders = toFolders(await c.list());
      const all = folders.find((f) => f.role === "all");
      // All Mail already holds everything at Gmail. Elsewhere, look in the folders people file things in.
      where = all ? [all.path] : folders.filter((f) => !["trash", "junk", "drafts"].includes(f.role ?? "")).slice(0, 12).map((f) => f.path);
    }
    const out: { path: string; headers: Header[] }[] = [];
    for (const path of where) {
      const lock = await c.getMailboxLock(path);
      try {
        const uids = ((await c.search(toQuery(terms, gmail), { uid: true })) || []).sort((a, b) => b - a).slice(0, limit);
        let headers = await fetchHeaders(c, uids, true);
        if (terms.attachment) headers = headers.filter((h) => h.files > 0);
        out.push({ path, headers });
      } catch (err) {
        if (!c.usable) throw err;
      } finally {
        lock.release();
      }
    }
    return out;
  });
}
