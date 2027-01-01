import { createHash, createHmac, randomBytes } from "node:crypto";
import { and, asc, desc, eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { stream } from "hono/streaming";
import type { Config, MailAccess, MailOp, Outgoing, OutgoingAttachment, SyncRequest } from "../shared/types.ts";
import { type AgentDeps, cleanScopes, type VaultStore } from "./agents/access.ts";
import { mcpRoutes } from "./agents/mcp.ts";
import { oauthRoutes } from "./agents/oauth.ts";
import { aiRoutes, sharedAi } from "./ai.ts";
import { authRoutes } from "./auth.ts";
import { createCodes } from "./codes.ts";
import { allow, type Db, getVault, putVault } from "./db/index.ts";
import { body, clientIp, hash, type Json, origin } from "./http.ts";
import { createNotices, type Later, type Postman } from "./letters.ts";
import { createLogin } from "./login.ts";
import { discover } from "./mail/discover.ts";
import { MailError } from "./mail/errors.ts";
import { allowsPrivate } from "./mail/guard.ts";
import { fetchBodies, fetchPart, headersByUid, listFolders, olderHeaders, performOps, searchMail, syncFolders } from "./mail/imap.ts";
import { onceIn } from "./mail/once.ts";
import { exchange, OAUTH, oauthClients, renewedRefresh } from "./mail/oauth-token.ts";
import { saveDraft, sendMail, verifySmtp } from "./mail/smtp.ts";
import { ownPicture, pictures } from "./pictures.ts";
import { pinnedFetch } from "./pinned.ts";

export const VERSION = "0.1.1";

/** How many different wrong passwords one person may try, and how long the wait is after that. */
const GUESSES = { max: 25, window: 15 * 60_000 };

export type AppOptions = {
  mode: Config["mode"];
  /** Without one, everything stays in the browser: no sync, no agents, no shared AI help. */
  db: Db | null;
  /** Signs things that must survive a restart. Hosted: from the environment. */
  secret: string;
  publicUrl?: string;
  vaults?: VaultStore;
  syncServer?: string;
  bridge?: Config["bridge"];
  mcpUrl?: string;
  /** Desktop: the server it syncs with has AI help to share. */
  ai?: Config["ai"];
  /** Desktop: the server it syncs with asks for a code from an email. */
  codes?: boolean;
  /** Sends Koel's own emails. Without it nobody is asked to confirm their address. */
  postman?: Postman;
  /** How an email is sent without anybody waiting for it, where the server needs to be told. */
  later?: Later;
  /** Desktop: the browser that signs in is not the app, so the answer goes to the app this way. */
  onSignIn?: (result: unknown) => void;
};

/** The database as the vault store: the hosted case. */
export function dbVaults(db: Db): VaultStore {
  return { get: (userId) => getVault(db, userId), put: (userId, base, data) => putVault(db, userId, base, data) };
}

const isAccess = (a: unknown): a is MailAccess => {
  const x = a as MailAccess;
  const ep = (e: MailAccess["imap"]) => !!e && typeof e.host === "string" && Number.isInteger(e.port) && ["tls", "starttls", "none"].includes(e.security);
  return !!x && ep(x.imap) && ep(x.smtp) && !!x.auth && typeof x.auth.user === "string" && (x.auth.type === "password" ? typeof x.auth.pass === "string" : typeof x.auth.refresh === "string");
};

function accessOf(b: Json): MailAccess {
  if (!isAccess(b.access)) throw new MailError("refused", "The account details were incomplete.");
  return b.access;
}

const numbers = (v: unknown, max: number): number[] => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, max) : []);
const cleanPath = (v: unknown): string => {
  if (typeof v !== "string" || !v || v.length > 1000 || /[\r\n\0]/.test(v)) throw new MailError("missing", "That folder name is not valid.");
  return v;
};

const folderRequests = (v: unknown): SyncRequest[] => (Array.isArray(v) ? v : []).slice(0, 30).map((f: SyncRequest) => ({ path: cleanPath(f.path), state: f.state, limit: Math.min(500, Number(f.limit) || 100), quick: f.quick === true }));
const statusOf = (err: MailError): number => ({ auth: 401, blocked: 403, closed: 403, missing: 404, refused: 400, timeout: 504, connect: 502, server: 502, unsure: 502 })[err.code];

/** A plain page for a browser tab that has done its part. */
export const notice = (title: string, text: string): string => {
  const safe = (x: string) => x.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${safe(title)}</title><style>html{background:#0a0a0a;color:#ededed;font:15px/1.5 Geist,-apple-system,"Segoe UI",sans-serif}body{min-height:90vh;margin:0;display:grid;place-content:center;text-align:center;gap:6px;padding:24px}h1{font-size:20px;font-weight:600;margin:0}p{margin:0;color:#a6a6a6}</style><h1>${safe(title)}</h1><p>${safe(text)}</p>`;
};

/** The directory Microsoft keeps personal accounts in. Any other one belongs to a company or a school. */
const PERSONAL = "9188040d-6c67-4c5b-b112-36a304b66dad";

export function createApp(options: AppOptions): Hono {
  const { mode, db, secret } = options;
  const app = new Hono();
  const hosted = mode === "web";

  app.onError((err, c) => {
    if (err instanceof MailError) {
      return c.json({ error: err.message, code: err.code, ...(err.said ? { said: err.said } : {}) }, statusOf(err) as 400);
    }
    // Never log the request: it can hold account passwords. A failed query's message lists its values, so only its code is kept.
    const why = err.message.startsWith("Failed query") ? `database ${(err.cause as { code?: string } | undefined)?.code ?? ""}` : err.message.slice(0, 200);
    console.error("request failed", c.req.method, new URL(c.req.url).pathname, err.name, why);
    return c.json({ error: "Something went wrong on the server. Try again." }, 500);
  });

  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    if (c.req.path.startsWith("/api/")) c.header("Cache-Control", "no-store");
  });

  const home = options.publicUrl?.replace(/\/$/, "");
  const tell = db && options.postman ? createNotices(db, options.postman, home, options.later) : null;
  const login = db ? createLogin(db, { secret, joined: (userId) => tell?.google(userId, true), publicUrl: options.publicUrl, google: hosted ? oauthClients().google : undefined }) : null;
  const codes = db && options.postman ? createCodes(db, secret, options.postman, home) : null;
  const config: Omit<Config, "mcp"> = {
    version: VERSION,
    mode,
    sync: !!db,
    ...(options.syncServer ? { syncServer: options.syncServer } : {}),
    oauth: { google: !!oauthClients().google, microsoft: !!oauthClients().microsoft },
    ...(oauthClients().google && !oauthClients().google!.verified ? { googleWarns: true } : {}),
    googleLogin: !!login?.google,
    codes: options.codes ?? !!codes,
    ai: options.ai ?? (hosted && !!db && sharedAi()),
    nearby: allowsPrivate(),
    maxAttachmentBytes: hosted ? (db ? 20 : 3) * 1024 * 1024 : 25 * 1024 * 1024,
    ...(options.bridge ? { bridge: options.bridge } : {}),
  };
  app.get("/api/config", (c) => c.json({ ...config, mcp: options.mcpUrl ?? `${origin(c, options.publicUrl)}/mcp` } satisfies Config));

  /* Only this app's own pages may use the API. The custom header cannot be sent cross-site without permission. */
  app.use("/api/*", async (c, next) => {
    if (c.req.path.startsWith("/api/tools/") || c.req.path === "/api/config" || c.req.path.startsWith("/api/oauth/callback/") || c.req.path === "/api/auth/callback/google") return next();
    if (c.req.header("x-koel") !== "1") return c.json({ error: "This address is for the Koel app." }, 403);
    return next();
  });
  const upTo = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => c.json({ error: "That is too large to send from here." }, 413) });
  app.use("/api/*", upTo(hosted ? 12 * 1024 * 1024 : 80 * 1024 * 1024));
  app.use("/mcp", upTo(12 * 1024 * 1024));
  app.use("/oauth/*", upTo(64 * 1024));

  const agents: AgentDeps | null = db && login ? { db, login, vaults: options.vaults ?? dbVaults(db), publicUrl: options.publicUrl, tell } : null;
  if (db && login) app.route("/api", authRoutes(db, login, secret, codes, tell, options.publicUrl));
  if (agents) {
    app.route("/", mcpRoutes(agents));
    app.route("/", oauthRoutes(agents));
  }

  /* Mail. The account details arrive with each request, are used, and are forgotten. */

  const recent = new Map<string, { n: number; until: number }>();
  const mail = new Hono<{ Variables: { user: string } }>();

  /**
   * Every address below signs in to a mailbox, so each could be used to guess someone's password. Different
   * wrong ones are counted. The same one again, from a device whose saved password is out of date, is not.
   */
  const barred = new Map<string, number>();
  const wrong = new Set<string>();
  const counts = new Map<string, { n: number; until: number }>();
  const mayGuess = async (user: string): Promise<boolean> => {
    if (db) return allow(db, `guess:${user}`, GUESSES.max, GUESSES.window);
    const now = Date.now();
    const had = counts.get(user);
    if (counts.size > 5000) counts.clear();
    const next = had && had.until > now ? { n: had.n + 1, until: had.until } : { n: 1, until: now + GUESSES.window };
    counts.set(user, next);
    return next.n <= GUESSES.max;
  };
  const spice = randomBytes(32);
  const wrongPassword = async (user: string, access: MailAccess | undefined) => {
    if (access?.auth?.type !== "password") return;
    const mark = createHmac("sha256", spice).update(JSON.stringify([user, access.imap?.host, access.auth.user, access.auth.pass])).digest("base64url");
    if (wrong.has(mark)) return;
    if (wrong.size > 20_000) wrong.clear();
    wrong.add(mark);
    // Counted for the mailbox too, so that many logins together get no more tries at one than a single login.
    const target = createHmac("sha256", secret).update(`${access.imap?.host} ${access.auth.user}`.toLowerCase()).digest("base64url");
    const [mine, theirs] = [await mayGuess(user), !db || (await allow(db, `guess-at:${target}`, GUESSES.max * 2, GUESSES.window))];
    if (mine && theirs) return;
    if (barred.size > 5000) barred.clear();
    barred.set(user, Date.now() + GUESSES.window);
  };
  mail.use("*", async (c, next) => {
    if (hosted) {
      const user = login ? await login.mailer(c) : null;
      if (login && !user) return c.json({ error: "Sign in first.", code: "session" }, 401);
      const key = user ?? clientIp(c);
      const now = Date.now();
      const slot = recent.get(key);
      if (!slot || slot.until < now) {
        if (recent.size > 5000) recent.clear();
        recent.set(key, { n: 1, until: now + 60_000 });
      } else if (++slot.n > 600) return c.json({ error: "Too many requests. Koel will try again in a minute." }, 429);
      if ((barred.get(key) ?? 0) > now) return c.json({ error: "Too many wrong passwords. Wait a few minutes and try again." }, 429);
      c.set("user", key);
    }
    await next();
    if (hosted && c.error instanceof MailError && c.error.code === "auth") await wrongPassword(c.get("user"), (await body(c)).access);
  });

  /** Tell the app when a sign-in token was replaced, so its vault keeps the current one. */
  const reply = (c: Context, access: MailAccess, data: unknown) => {
    const next = renewedRefresh(access.auth);
    if (next) c.header("X-Renewed-Auth", next);
    return c.json(data as Json);
  };

  mail.post("/discover", async (c) => {
    const email = String((await body(c)).email ?? "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new MailError("refused", "Enter a full email address.");
    return c.json(await discover(email));
  });

  mail.post("/probe", async (c) => {
    const access = accessOf(await body(c));
    if (hosted && db && !(await allow(db, `probe:${c.get("user")}`, 40, 900_000))) return c.json({ error: "Too many tries. Wait a few minutes and try again." }, 429);
    // A mailbox that may be read but not sent from is still worth having. The person decides.
    const sends = verifySmtp(access).then(() => "", (err) => { if ((err as MailError).code === "closed") return (err as MailError).said || "closed"; throw err; });
    const [folders, mute] = await Promise.all([listFolders(access, "live"), sends]);
    return reply(c, access, { folders, ...(mute ? { mute } : {}) });
  });

  mail.post("/folders", async (c) => {
    const access = accessOf(await body(c));
    return reply(c, access, { folders: await listFolders(access) });
  });

  mail.post("/sync", async (c) => {
    const b = await body(c);
    const access = accessOf(b);
    return reply(c, access, { results: await syncFolders(access, folderRequests(b.folders)) });
  });

  /** Several mailboxes in one request, which is how an open Koel looks for mail all day. Each answers on a line of its own, as soon as it has one. */
  mail.post("/syncs", async (c) => {
    const jobs = ((await body(c)).jobs ?? []) as Json[];
    if (!Array.isArray(jobs) || !jobs.length || jobs.length > 40) throw new MailError("refused", "The account details were incomplete.");
    const user = c.get("user");
    c.header("Content-Type", "application/x-ndjson");
    c.header("X-Accel-Buffering", "no");
    return stream(c, async (s) => {
      await Promise.all(jobs.map(async (job, i) => {
        let line: Json;
        try {
          const access = accessOf(job ?? {});
          const results = await syncFolders(access, folderRequests(job.folders));
          line = { i, results, renewed: renewedRefresh(access.auth) };
        } catch (err) {
          const e = err instanceof MailError ? err : new MailError("server", "Something went wrong on the server. Try again.");
          if (hosted && e.code === "auth") await wrongPassword(user, job?.access).catch(() => {});
          line = { i, error: e.message, code: e.code, status: statusOf(e), ...(e.said ? { said: e.said } : {}) };
        }
        await s.write(`${JSON.stringify(line)}\n`);
      }));
    });
  });

  mail.post("/older", async (c) => {
    const b = await body(c);
    const access = accessOf(b);
    const uids = (Array.isArray(b.uids) ? b.uids : []).filter((u: unknown) => Number.isInteger(u) && (u as number) > 0).slice(0, 100);
    if (uids.length) return reply(c, access, { headers: await headersByUid(access, cleanPath(b.path), uids, "sync"), done: false });
    return reply(c, access, await olderHeaders(access, cleanPath(b.path), Number(b.before) || 0, Math.min(500, Number(b.limit) || 200)));
  });

  mail.post("/bodies", async (c) => {
    const b = await body(c);
    const access = accessOf(b);
    return reply(c, access, { bodies: await fetchBodies(access, cleanPath(b.path), numbers(b.uids, 50), b.ahead ? "sync" : "live") });
  });

  mail.post("/part", async (c) => {
    const b = await body(c);
    const access = accessOf(b);
    if (!/^[0-9.]{1,40}$/.test(String(b.part))) throw new MailError("missing", "That attachment is not valid.");
    const file = await fetchPart(access, cleanPath(b.path), Number(b.uid), String(b.part));
    // Always a download, never a page: a hostile attachment must not run as part of this site.
    c.header("Content-Type", "application/octet-stream");
    c.header("Content-Disposition", "attachment");
    c.header("Content-Security-Policy", "sandbox; default-src 'none'");
    return stream(c, async (s) => {
      for (let i = 0; i < file.data.length; i += 256 * 1024) await s.write(file.data.subarray(i, i + 256 * 1024) as Uint8Array<ArrayBuffer>);
    });
  });

  mail.post("/ops", async (c) => {
    const b = await body(c);
    const access = accessOf(b);
    const ops = (Array.isArray(b.ops) ? b.ops : []).slice(0, 100).map((o: MailOp) => ({ ...o, path: cleanPath(o.path), uids: numbers(o.uids, 2000) }));
    return reply(c, access, { results: await performOps(access, ops) });
  });

  mail.post("/search", async (c) => {
    const b = await body(c);
    const access = accessOf(b);
    return reply(c, access, { results: await searchMail(access, b.terms ?? {}, [], Math.min(100, Number(b.limit) || 50)) });
  });

  const once = onceIn(db);
  type Uploaded = OutgoingAttachment & { upload?: { id: string; key: string; parts: number } };
  async function collect(m: Outgoing, user: string): Promise<Outgoing> {
    const attachments: OutgoingAttachment[] = [];
    for (const a of (m.attachments ?? []) as Uploaded[]) {
      if (!a.upload) {
        attachments.push(a);
        continue;
      }
      if (!db) throw new MailError("refused", "This Koel has no database, so it cannot send files this large. The desktop app can.");
      const rows = await db.q.select({ data: db.t.uploads.data }).from(db.t.uploads).where(and(eq(db.t.uploads.id, a.upload.id), eq(db.t.uploads.userId, user))).orderBy(asc(db.t.uploads.idx));
      if (rows.length !== a.upload.parts) throw new MailError("missing", `${a.name} did not finish uploading. Attach it again.`);
      const key = await crypto.subtle.importKey("raw", Buffer.from(a.upload.key, "base64url"), "AES-GCM", false, ["decrypt"]);
      const parts = await Promise.all(
        rows.map(async (r) => {
          const raw = Buffer.from(r.data, "base64");
          return Buffer.from(await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.subarray(0, 12) }, key, raw.subarray(12)));
        }),
      );
      attachments.push({ name: a.name, type: a.type, size: a.size, data: Buffer.concat(parts).toString("base64") });
    }
    return { ...m, attachments };
  }
  const dropUploads = async (m: Outgoing, user: string) => {
    for (const a of (m.attachments ?? []) as Uploaded[]) if (a.upload && db) await db.q.delete(db.t.uploads).where(and(eq(db.t.uploads.id, a.upload.id), eq(db.t.uploads.userId, user)));
  };

  /** Attachments larger than one request are sent in pieces, each encrypted in the browser first. */
  mail.post("/upload", async (c) => {
    if (!db) return c.json({ error: "This Koel has no database, so it cannot send files this large. The desktop app can." }, 400);
    const b = await body(c);
    if (typeof b.id !== "string" || typeof b.data !== "string" || !(b.idx >= 0 && b.idx < 12)) return c.json({ error: "Something was missing. Try again." }, 400);
    await db.q.insert(db.t.uploads).values({ id: b.id.slice(0, 40), idx: Number(b.idx), userId: c.get("user") ?? "local", data: b.data, createdAt: Date.now() }).onConflictDoNothing();
    return c.json({ ok: true });
  });

  mail.post("/send", async (c) => {
    const b = await body(c);
    const access = accessOf(b);
    const user = c.get("user") ?? "local";
    const messageId = typeof b.message?.messageId === "string" ? b.message.messageId : "";
    const id = messageId && hash(JSON.stringify([user, messageId]));
    const before = id ? await once.begin(id) : "new";
    if (before === "done") return reply(c, access, { messageId, filed: true });
    if (before === "busy") return c.json({ error: "This is being sent already.", code: "sending" }, 409);
    if (before === "unsure") throw new MailError("unsure", "An earlier try to send this ended without an answer, so it may have gone out. Look in Sent before you send it again.");
    let out = false;
    try {
      if (hosted && db && !(await allow(db, `send:${user}`, 200, 3600_000))) {
        if (id) await once.undo(id);
        return c.json({ error: "That is a lot of mail in one hour. Wait a while before sending more." }, 429);
      }
      const result = await sendMail(access, await collect(b.message, user), !!b.fileSent, async () => {
        out = true;
        if (id) await once.done(id);
      });
      // It is on its way. Pieces left behind are cleared later.
      await dropUploads(b.message, user).catch(() => {});
      return reply(c, access, result);
    } catch (err) {
      // Kept when nobody knows, so that asking again cannot send it a second time.
      if (id && !out && !(err instanceof MailError && err.code === "unsure")) await once.undo(id).catch(() => {});
      throw err;
    }
  });

  mail.post("/draft", async (c) => {
    const b = await body(c);
    const access = accessOf(b);
    const saved = await saveDraft(access, await collect(b.message, c.get("user") ?? "local"));
    if (b.replace?.uid) await performOps(access, [{ op: "delete", path: cleanPath(b.replace.path), uids: numbers([b.replace.uid], 1) }]);
    return reply(c, access, saved);
  });

  mail.post("/pictures", async (c) => c.json({ pictures: await pictures((await body(c)).people) }));

  mail.post("/unsubscribe", async (c) => {
    const b = await body(c);
    const res = await pinnedFetch(String(b.url), { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" }, maxBytes: 2048 });
    return c.json({ ok: res.status < 400 });
  });
  app.route("/api/mail", mail);
  app.route("/api/ai", aiRoutes({ db, hosted, user: async (c) => (hosted ? (login ? login.user(c) : clientIp(c)) : "local") }));

  /* Connecting an account through Google or Microsoft */

  type Pending = { state: string; verifier: string; redirect: string };
  const waiting = new Map<string, Pending>();

  app.post("/api/oauth/start", async (c) => {
    if (hosted && login && !(await login.user(c))) return c.json({ error: "Sign in first." }, 401);
    const b = await body(c);
    const provider = b.provider as "google" | "microsoft";
    const client = oauthClients()[provider];
    if (!client) return c.json({ error: "That sign-in is not set up on this server." }, 400);
    const state = randomBytes(16).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    let base = origin(c, options.publicUrl);
    // Microsoft lets an installed app come back to any port, but only when it is written this way.
    if (!hosted && provider === "microsoft") base = base.replace("127.0.0.1", "localhost");
    const redirect = `${base}/api/oauth/callback/${provider}`;
    if (options.onSignIn) {
      if (waiting.size > 20) waiting.clear();
      waiting.set(state, { state, verifier, redirect });
    } else setCookie(c, "koel_oauth", JSON.stringify({ state, verifier, redirect }), { httpOnly: true, sameSite: "Lax", secure: redirect.startsWith("https:"), path: "/api/oauth", maxAge: 600 });
    const url = new URL(OAUTH[provider].authorize);
    url.search = new URLSearchParams({
      client_id: client.id, redirect_uri: redirect, response_type: "code", scope: `${OAUTH[provider].scope} ${OAUTH[provider].also}`.trim(), state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
      ...(b.email ? { login_hint: String(b.email) } : {}), ...OAUTH[provider].extra,
    }).toString();
    return c.json({ url: url.toString() });
  });

  app.get("/api/oauth/callback/:provider", async (c) => {
    const provider = c.req.param("provider") as "google" | "microsoft";
    const state = c.req.query("state") ?? "";
    const page = (data: { ok?: boolean; error?: string } & Json) => {
      if (options.onSignIn) {
        waiting.delete(state);
        options.onSignIn({ state, ...data });
        c.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
        return c.html(notice(data.ok ? "You are signed in" : "That did not work", data.ok ? "Go back to Koel. You can close this page." : (data.error ?? "")));
      }
      // The result goes only to the window that opened this one, on this same site.
      const nonce = randomBytes(12).toString("base64url");
      c.header("Content-Security-Policy", `default-src 'none'; script-src 'nonce-${nonce}'`);
      deleteCookie(c, "koel_oauth", { path: "/api/oauth" });
      const json = JSON.stringify(data).replace(/</g, "\\u003c");
      return c.html(`<!doctype html><title>Koel</title><p>You can close this window.</p><script nonce="${nonce}">new BroadcastChannel("koel-oauth").postMessage(${json});window.close()</script>`);
    };
    let kept: Pending | undefined;
    try {
      kept = options.onSignIn ? waiting.get(state) : JSON.parse(getCookie(c, "koel_oauth") ?? "");
    } catch {
      // Handled below, together with one that was never started.
    }
    // An unknown page load must not disturb a sign-in that is still going on in the app.
    if (!kept && options.onSignIn) return c.html(notice("Nothing to finish here", "Start again from Koel."), 400);
    if (!kept) return page({ error: "That sign-in took too long. Try again." });
    if (c.req.query("error") || c.req.query("state") !== kept.state || !(provider in OAUTH)) return page({ error: "The sign-in was cancelled." });
    const json = await exchange(provider, { grant_type: "authorization_code", code: c.req.query("code") ?? "", redirect_uri: kept.redirect, code_verifier: kept.verifier, ...(provider === "microsoft" ? { scope: OAUTH.microsoft.scope } : {}) });
    if (typeof json.refresh_token !== "string") return page({ error: "No lasting access was granted. Remove Koel from your account's connected apps and try again." });
    const claims = JSON.parse(Buffer.from(String(json.id_token).split(".")[1] ?? "", "base64url").toString("utf8") || "{}");
    const refresh = json.refresh_token;
    const picture = await ownPicture(provider, claims, async () => String((await exchange(provider, { grant_type: "refresh_token", refresh_token: refresh, scope: OAUTH[provider].also })).access_token));
    return page({ ok: true, state: kept.state, provider, client: oauthClients()[provider]!.id, refresh, email: claims.email ?? claims.preferred_username ?? "", name: claims.name ?? "", picture, ...(provider === "microsoft" ? { personal: claims.tid === PERSONAL } : {}) });
  });

  /* Agents, as the app manages them */

  if (db && login) {
    const { q, t } = db;
    const own = login.user;
    /** What an agent may do, and in which profiles. */
    const reach = (b: Json) => ({ scopes: JSON.stringify(cleanScopes(b.scopes)), profiles: JSON.stringify(Array.isArray(b.profiles) ? b.profiles.map(String).slice(0, 50) : []) });
    app.get("/api/agents", async (c) => {
      const user = await own(c);
      if (!user) return c.json({ error: "Sign in first." }, 401);
      const [rows, events] = await Promise.all([
        q.select().from(t.agents).where(eq(t.agents.userId, user)).orderBy(desc(t.agents.createdAt)),
        q.select({ event: t.agentEvents, name: t.agents.name }).from(t.agentEvents).leftJoin(t.agents, eq(t.agents.id, t.agentEvents.agentId)).where(eq(t.agentEvents.userId, user)).orderBy(desc(t.agentEvents.at)).limit(50),
      ]);
      return c.json({
        agents: rows.map(({ userId: _, scopes, profiles, ...a }) => ({ ...a, scopes: JSON.parse(scopes), profiles: JSON.parse(profiles) })),
        events: events.map(({ event: { userId: _, ...e }, name }) => ({ ...e, ok: !!e.ok, agentName: name ?? "Removed agent" })),
      });
    });
    app.post("/api/agents", async (c) => {
      const user = await own(c);
      if (!user) return c.json({ error: "Sign in first." }, 401);
      const b = await body(c);
      if (typeof b.hash !== "string" || typeof b.wrap !== "string" || !b.name) return c.json({ error: "Give the agent a name." }, 400);
      const id = randomBytes(9).toString("base64url");
      await q.insert(t.agents).values({ id, userId: user, name: String(b.name).slice(0, 60), ...reach(b), via: "key", createdAt: Date.now() });
      await q.insert(t.agentTokens).values({ hash: b.hash, agentId: id, kind: "key", wrap: b.wrap });
      await tell?.agent(user, String(b.name), cleanScopes(b.scopes));
      return c.json({ id });
    });
    app.patch("/api/agents/:id", async (c) => {
      const user = await own(c);
      if (!user) return c.json({ error: "Sign in first." }, 401);
      const b = await body(c);
      await q.update(t.agents).set(reach(b)).where(and(eq(t.agents.id, c.req.param("id")), eq(t.agents.userId, user)));
      return c.json({ ok: true });
    });
    app.delete("/api/agents/:id", async (c) => {
      const user = await own(c);
      if (!user) return c.json({ error: "Sign in first." }, 401);
      await q.delete(t.agents).where(and(eq(t.agents.id, c.req.param("id")), eq(t.agents.userId, user)));
      return c.json({ ok: true });
    });
  }

  app.all("/api/*", (c) => c.json({ error: "There is nothing at this address." }, 404));
  return app;
}
