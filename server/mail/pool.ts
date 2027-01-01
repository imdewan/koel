import { createHash } from "node:crypto";
import { ImapFlow } from "imapflow";
import type { MailAccess } from "../../shared/types.ts";
import { accessTokenFor, forgetToken } from "./oauth-token.ts";
import { MailError, toMailError } from "./errors.ts";
import { resolveTarget } from "./guard.ts";

/**
 * Signing in to IMAP costs four or more round trips, which is most of the wait when opening a
 * message. Connections are therefore kept warm and reused. Each account has separate lanes so a
 * long history download never holds up something the person just clicked.
 */
export type Lane = "live" | "sync" | "idle";

type Entry = { client: ImapFlow; ready: Promise<ImapFlow>; busy: number; timer?: NodeJS.Timeout; used: number };
const pool = new Map<string, Entry>();

let idleMs = 55_000;
/** Hosts allow about a thousand open connections, files and the database included. */
const MOST = 600;
/** Close the connections that have waited longest, to make room for a new one. */
function makeRoom(): void {
  if (pool.size < MOST) return;
  const waiting = [...pool].filter(([, e]) => e.client && !e.busy).sort((a, b) => a[1].used - b[1].used);
  for (const [key, entry] of waiting.slice(0, pool.size - MOST + 30)) drop(key, entry);
}

export function setPoolIdle(ms: number): void {
  idleMs = ms;
}

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("base64url");

/** Identity of a mailbox: the password is part of it, so a wrong one can never borrow a good connection. */
export function accessKey(access: MailAccess): string {
  const { auth } = access;
  return digest([access.imap, auth.user, auth.type === "password" ? auth.pass : auth.refresh]);
}

/** Outlook now and then turns a good sign-in away. It depends on which of its servers answers, so the next one may not. */
const TURNS = 6;
const PATIENCE = 12_000;
/** A server that could not be reached gets this many more tries, each at another of its addresses. */
const MORE = 2;

export async function createClient(access: MailAccess, opts: { autoIdle?: boolean } = {}): Promise<ImapFlow> {
  const until = Date.now() + PATIENCE;
  let renewed = false;
  /** Why the mailbox stayed shut. A later try that fails on the way there says less than this. */
  let shut: MailError | null = null;
  let more = MORE;
  for (let turn = 0; ; turn++) {
    try {
      return await connect(access, opts, turn);
    } catch (err) {
      const e = err as MailError;
      if (e.code === "closed") shut = e;
      if (e.passing && !shut && more-- > 0 && Date.now() < until) {
        await new Promise((done) => setTimeout(done, 200));
        continue;
      }
      if (access.auth.type !== "oauth" || Date.now() > until) throw shut ?? err;
      if (shut && turn + 1 < TURNS) await new Promise((done) => setTimeout(done, 150 * (turn + 1)));
      else if (e.code === "auth" && e.said && !renewed) {
        renewed = true;
        forgetToken(access.auth);
      } else throw shut ?? err;
    }
  }
}

async function connect(access: MailAccess, opts: { autoIdle?: boolean }, turn: number): Promise<ImapFlow> {
  const target = await resolveTarget(access.imap, turn);
  const secure = access.imap.security === "tls";
  const auth =
    access.auth.type === "password"
      ? { user: access.auth.user, pass: access.auth.pass }
      : { user: access.auth.user, accessToken: await accessTokenFor(access.auth) };
  const client = new ImapFlow({
    host: target.host,
    port: target.port,
    secure,
    // Checked before the password is sent: someone in between can hide that the server offers encryption.
    ...(access.imap.security === "starttls" ? { doSTARTTLS: true } : {}),
    ...(target.servername ? { servername: target.servername } : {}),
    auth,
    logger: false,
    clientInfo: { name: "Koel", version: "0.1" },
    disableAutoIdle: !opts.autoIdle,
    connectionTimeout: 12_000,
    greetingTimeout: 10_000,
    socketTimeout: opts.autoIdle ? 5 * 60_000 : 60_000,
    maxLiteralSize: 60 * 1024 * 1024,
    // Proton Bridge and other local helpers present a certificate they made themselves.
    tls: { rejectUnauthorized: !target.local, minVersion: "TLSv1.2" },
  });
  // Without a listener a dropped socket would take the whole process down.
  client.on("error", () => {});
  try {
    await client.connect();
  } catch (err) {
    client.close();
    throw toMailError(err, access.imap.host);
  }
  if (access.imap.security === "starttls" && !client.secureConnection) {
    client.close();
    throw new MailError("connect", `${access.imap.host} did not offer an encrypted connection.`);
  }
  return client;
}

function drop(key: string, entry: Entry): void {
  if (pool.get(key) === entry) pool.delete(key);
  clearTimeout(entry.timer);
  entry.client?.close();
}

async function acquire(key: string, access: MailAccess): Promise<Entry> {
  const have = pool.get(key);
  if (have) {
    const client = await have.ready;
    if (client.usable) return have;
    drop(key, have);
  }
  makeRoom();
  const entry = { busy: 0, used: Date.now() } as Entry;
  entry.ready = createClient(access).then((client) => {
    entry.client = client;
    client.on("close", () => pool.get(key) === entry && pool.delete(key));
    return client;
  });
  pool.set(key, entry);
  try {
    await entry.ready;
  } catch (err) {
    if (pool.get(key) === entry) pool.delete(key);
    throw err;
  }
  return entry;
}

const DROPPED = /NoConnection|EConnectionClosed|ECONNRESET|EPIPE|ETIMEOUT|Connection not available|Unexpected close|closed/i;

/** Run something on a warm connection. A connection that died while idle is replaced once, unseen. */
export async function withClient<T>(access: MailAccess, lane: Lane, fn: (client: ImapFlow) => Promise<T>, retry = true): Promise<T> {
  const key = `${accessKey(access)}:${lane}`;
  const reused = pool.has(key);
  const entry = await acquire(key, access);
  clearTimeout(entry.timer);
  entry.busy++;
  try {
    return await fn(entry.client);
  } catch (err) {
    const e = err as { code?: string; message?: string };
    const gone = !entry.client.usable || DROPPED.test(`${e.code} ${e.message}`);
    if (gone) drop(key, entry);
    if (gone && reused && retry) return withClient(access, lane, fn, false);
    throw toMailError(err, access.imap.host);
  } finally {
    entry.busy--;
    entry.used = Date.now();
    if (!entry.busy && pool.get(key) === entry) {
      entry.timer = setTimeout(() => drop(key, entry), idleMs);
      entry.timer.unref?.();
    }
  }
}

export function closeAll(): void {
  for (const [key, entry] of pool) drop(key, entry);
}
