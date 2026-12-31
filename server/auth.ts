import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { allow, type Db, sweep } from "./db.ts";
import { body } from "./http.ts";

export const hash = (s: string): string => createHash("sha256").update(s).digest("base64url");
const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const SESSION_DAYS = 90;
const MAX_VAULT = 8 * 1024 * 1024;

export function clientIp(c: Context): string {
  return c.req.header("x-real-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0].trim() ?? "local";
}

const isHttps = (c: Context) => new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https";
const cookieName = (c: Context) => (isHttps(c) ? "__Host-magpie" : "magpie");

async function startSession(c: Context, db: Db, userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  await db.run("insert into sessions (hash, user_id, created_at, expires_at) values ($1, $2, $3, $4)", [hash(token), userId, now, now + SESSION_DAYS * 86_400_000]);
  setCookie(c, cookieName(c), token, { httpOnly: true, secure: isHttps(c), sameSite: "Strict", path: "/", maxAge: SESSION_DAYS * 86_400 });
}

const seen = new Map<string, { userId: string; until: number }>();

/** Who is asking. Remembered for half a minute so a burst of mail requests costs one lookup. */
export async function sessionUser(c: Context, db: Db): Promise<string | null> {
  const token = getCookie(c, cookieName(c));
  if (!token) return null;
  const key = hash(token);
  const now = Date.now();
  const hit = seen.get(key);
  if (hit && hit.until > now) return hit.userId;
  const [row] = await db.all<{ user_id: string }>("select user_id from sessions where hash = $1 and expires_at > $2", [key, now]);
  if (!row) return null;
  if (seen.size > 5000) seen.clear();
  seen.set(key, { userId: row.user_id, until: now + 30_000 });
  return row.user_id;
}

export function forgetSessions(userId: string): void {
  for (const [key, value] of seen) if (value.userId === userId) seen.delete(key);
}

type User = { id: string; email: string; kdf: string; auth_hash: string; wrapped: string; rec_hash: string; rec_wrapped: string };

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);
const cleanEmail = (v: unknown): string | null => {
  const s = text(v, 254)?.trim().toLowerCase();
  return s && /^[^\s@]+@[^\s@]+$/.test(s) ? s : null;
};

/** `secret` answers sign-in questions about addresses that have no account, so it cannot reveal which do. */
export function authRoutes(db: Db, secret: string): Hono {
  const app = new Hono();
  const bad = (c: Context, message: string, status: 400 | 401 | 409 | 429 = 400) => c.json({ error: message }, status);
  const slow = (c: Context) => bad(c, "Too many tries. Wait a few minutes and try again.", 429);

  app.post("/auth/params", async (c) => {
    const email = cleanEmail((await body(c)).email);
    if (!email) return bad(c, "Enter a valid email address.");
    if (!(await allow(db, `params:${clientIp(c)}`, 60, 600_000))) return slow(c);
    const [user] = await db.all<User>("select kdf from users where email = $1", [email]);
    if (user) return c.json({ kdf: JSON.parse(user.kdf) });
    const salt = createHmac("sha256", secret).update(email).digest().subarray(0, 16).toString("base64url");
    return c.json({ kdf: { alg: "argon2id", salt, m: 65536, t: 3, p: 1 } });
  });

  app.post("/auth/register", async (c) => {
    if (!(await allow(db, `register:${clientIp(c)}`, 10, 3600_000))) return slow(c);
    const b = await body(c);
    const email = cleanEmail(b.email);
    const authKey = text(b.authKey, 100);
    const wrapped = text(b.wrapped, 500);
    const recKey = text(b.recoveryAuth, 100);
    const recWrapped = text(b.recoveryWrapped, 500);
    const vault = text(b.vault, MAX_VAULT);
    if (!email || !authKey || !wrapped || !recKey || !recWrapped || !vault || !b.kdf) return bad(c, "Something was missing. Try again.");
    const id = randomBytes(12).toString("base64url");
    const now = Date.now();
    const made = await db.run(
      `insert into users (id, email, kdf, auth_hash, wrapped, rec_hash, rec_wrapped, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (email) do nothing`,
      [id, email, JSON.stringify(b.kdf), hash(authKey), wrapped, hash(recKey), recWrapped, now],
    );
    if (!made) return bad(c, "There is already a Magpie login for that address. Sign in instead.", 409);
    await db.run("insert into vaults (user_id, version, data, updated_at) values ($1, 1, $2, $3)", [id, vault, now]);
    await startSession(c, db, id);
    return c.json({ version: 1 });
  });

  app.post("/auth/login", async (c) => {
    const b = await body(c);
    const email = cleanEmail(b.email);
    const authKey = text(b.authKey, 100);
    if (!email || !authKey) return bad(c, "Enter your email and master password.");
    if (!(await allow(db, `login:${clientIp(c)}`, 30, 900_000)) || !(await allow(db, `login:${email}`, 15, 900_000))) return slow(c);
    const [user] = await db.all<User>("select * from users where email = $1", [email]);
    if (!same(user?.auth_hash ?? hash("none"), hash(authKey)) || !user) return bad(c, "That email and master password do not match.", 401);
    const [vault] = await db.all<{ version: number; data: string }>("select version, data from vaults where user_id = $1", [user.id]);
    await startSession(c, db, user.id);
    if (Math.random() < 0.05) void sweep(db).catch(() => {});
    return c.json({ wrapped: user.wrapped, vault: vault.data, version: Number(vault.version) });
  });

  app.post("/auth/recover", async (c) => {
    const b = await body(c);
    const email = cleanEmail(b.email);
    const recKey = text(b.recoveryAuth, 100);
    if (!email || !recKey) return bad(c, "Enter your email and recovery key.");
    if (!(await allow(db, `recover:${clientIp(c)}`, 10, 900_000)) || !(await allow(db, `recover:${email}`, 10, 900_000))) return slow(c);
    const [user] = await db.all<User>("select * from users where email = $1", [email]);
    if (!same(user?.rec_hash ?? hash("none"), hash(recKey)) || !user) return bad(c, "That email and recovery key do not match.", 401);
    const [vault] = await db.all<{ version: number; data: string }>("select version, data from vaults where user_id = $1", [user.id]);
    await startSession(c, db, user.id);
    return c.json({ recoveryWrapped: user.rec_wrapped, vault: vault.data, version: Number(vault.version) });
  });

  app.post("/auth/password", async (c) => {
    const userId = await sessionUser(c, db);
    if (!userId) return bad(c, "Sign in first.", 401);
    if (!(await allow(db, `password:${userId}`, 10, 900_000))) return slow(c);
    const b = await body(c);
    const [user] = await db.all<User>("select * from users where id = $1", [userId]);
    // A signed-in browser is not enough: prove the current password or the recovery key again.
    const proof = text(b.currentAuthKey, 100);
    const recovery = text(b.recoveryAuth, 100);
    const proven = (proof && same(user.auth_hash, hash(proof))) || (recovery && same(user.rec_hash, hash(recovery)));
    if (!proven) return bad(c, "That is not your current master password.", 401);
    const authKey = text(b.authKey, 100);
    const wrapped = text(b.wrapped, 500);
    if (!authKey || !wrapped || !b.kdf) return bad(c, "Something was missing. Try again.");
    await db.run("update users set kdf = $1, auth_hash = $2, wrapped = $3 where id = $4", [JSON.stringify(b.kdf), hash(authKey), wrapped, userId]);
    const newRec = text(b.newRecoveryAuth, 100);
    const newRecWrapped = text(b.newRecoveryWrapped, 500);
    if (newRec && newRecWrapped) await db.run("update users set rec_hash = $1, rec_wrapped = $2 where id = $3", [hash(newRec), newRecWrapped, userId]);
    await db.run("delete from sessions where user_id = $1", [userId]);
    forgetSessions(userId);
    await startSession(c, db, userId);
    return c.json({ ok: true });
  });

  app.post("/auth/logout", async (c) => {
    const token = getCookie(c, cookieName(c));
    if (token) {
      await db.run("delete from sessions where hash = $1", [hash(token)]);
      seen.delete(hash(token));
    }
    deleteCookie(c, cookieName(c), { path: "/", secure: isHttps(c) });
    return c.json({ ok: true });
  });

  app.post("/auth/delete", async (c) => {
    const userId = await sessionUser(c, db);
    if (!userId) return bad(c, "Sign in first.", 401);
    const authKey = text((await body(c)).authKey, 100);
    const [user] = await db.all<User>("select auth_hash from users where id = $1", [userId]);
    if (!authKey || !same(user.auth_hash, hash(authKey))) return bad(c, "That is not your master password.", 401);
    await db.run("delete from agent_tokens where agent_id in (select id from agents where user_id = $1)", [userId]);
    for (const table of ["agents", "agent_events", "uploads", "sessions", "vaults"]) await db.run(`delete from ${table} where user_id = $1`, [userId]);
    await db.run("delete from users where id = $1", [userId]);
    forgetSessions(userId);
    deleteCookie(c, cookieName(c), { path: "/", secure: isHttps(c) });
    return c.json({ ok: true });
  });

  app.get("/vault", async (c) => {
    const userId = await sessionUser(c, db);
    if (!userId) return bad(c, "Sign in first.", 401);
    const since = Number(c.req.query("since") ?? 0);
    const [row] = await db.all<{ version: number; data: string }>("select version, data from vaults where user_id = $1", [userId]);
    if (Number(row.version) === since) return c.body(null, 204);
    return c.json({ version: Number(row.version), data: row.data });
  });

  app.put("/vault", async (c) => {
    const userId = await sessionUser(c, db);
    if (!userId) return bad(c, "Sign in first.", 401);
    const b = await body(c);
    const data = text(b.data, MAX_VAULT);
    if (!data) return bad(c, "The vault is too large to save.");
    const next = await putVault(db, userId, Number(b.base), data);
    if (next) return c.json({ version: next });
    const [row] = await db.all<{ version: number; data: string }>("select version, data from vaults where user_id = $1", [userId]);
    return c.json({ version: Number(row.version), data: row.data }, 409);
  });

  return app;
}

/** Save only if nobody else saved first. The caller merges and tries again on a clash. */
export async function putVault(db: Db, userId: string, base: number, data: string): Promise<number | null> {
  const changed = await db.run("update vaults set version = version + 1, data = $1, updated_at = $2 where user_id = $3 and version = $4", [data, Date.now(), userId, base]);
  return changed ? base + 1 : null;
}
