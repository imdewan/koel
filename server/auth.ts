import { createHmac, timingSafeEqual } from "node:crypto";
import { isAPIError } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { type Codes } from "./codes.ts";
import { allow, type Db, getVault, putVault, sweep } from "./db/index.ts";
import { body, clientIp, hash, type Json } from "./http.ts";
import { type Auth, keepCookies, type Login } from "./login.ts";

const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const MAX_VAULT = 8 * 1024 * 1024;

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);
const cleanEmail = (v: unknown): string | null => {
  const s = text(v, 254)?.trim().toLowerCase();
  return s && /^[^\s@]+@[^\s@]+$/.test(s) ? s : null;
};

/** What the app makes when someone picks a master password. None of it can open the vault by itself. */
function sealed(b: Json) {
  const authKey = text(b.authKey, 100);
  const wrapped = text(b.wrapped, 500);
  const recovery = text(b.recoveryAuth, 100);
  const recoveryWrapped = text(b.recoveryWrapped, 500);
  const data = text(b.vault, MAX_VAULT);
  if (!authKey || !wrapped || !recovery || !recoveryWrapped || !data || !b.kdf) return null;
  return { authKey, row: { version: 1, data, kdf: JSON.stringify(b.kdf), wrapped, recoveryHash: hash(recovery), recoveryWrapped } };
}

/** One plain address, with nothing a mail program could read as a second one. */
const MAILABLE = /^[^\s@<>()[\]\\"',;:]+@[^\s@<>()[\]\\"',;:]+\.[^\s@<>()[\]\\"',;:.]{2,}$/;

/**
 * The app's own sign-in routes. Better Auth does the work; `secret` answers questions about addresses that have no login.
 * With `codes`, whoever makes a login first shows that they read mail at its address.
 */
export function authRoutes(db: Db, login: Login, secret: string, codes: Codes | null = null): Hono {
  const { q, t } = db;
  const app = new Hono();
  const bad = (c: Context, message: string, status: 400 | 401 | 409 | 429 = 400) => c.json({ error: message }, status);
  const slow = (c: Context) => bad(c, "Too many tries. Wait a few minutes and try again.", 429);
  const signInFirst = (c: Context) => bad(c, "Sign in first.", 401);
  const headersOf = (c: Context) => c.req.raw.headers;

  const vaultOf = async (userId: string) => (await q.select().from(t.vaults).where(eq(t.vaults.userId, userId)))[0];
  const userAt = async (email: string) => (await q.select().from(t.users).where(eq(t.users.email, email)))[0];
  const keep = (userId: string, row: NonNullable<ReturnType<typeof sealed>>["row"]) => q.insert(t.vaults).values({ userId, ...row, updatedAt: Date.now() });

  /** Take a login away, with everything that belongs to it. */
  const erase = async (userId: string): Promise<void> => {
    await q.delete(t.uploads).where(eq(t.uploads.userId, userId));
    await q.delete(t.users).where(eq(t.users.id, userId));
    login.forget(userId);
  };

  /** Is this the key made from the current master password? */
  const proves = async (auth: Auth, userId: string, authKey: unknown): Promise<boolean> => {
    const key = text(authKey, 100);
    const ctx = await auth.$context;
    const stored = key && (await ctx.internalAdapter.findCredentialAccount(userId))?.password;
    return !!stored && ctx.password.verify({ hash: stored, password: key });
  };

  app.post("/auth/params", async (c) => {
    const email = cleanEmail((await body(c)).email);
    if (!email) return bad(c, "Enter a valid email address.");
    if (!(await allow(db, `params:${clientIp(c)}`, 60, 600_000))) return slow(c);
    const [row] = await q.select({ kdf: t.vaults.kdf }).from(t.vaults).innerJoin(t.users, eq(t.users.id, t.vaults.userId)).where(eq(t.users.email, email));
    if (row) return c.json({ kdf: JSON.parse(row.kdf) });
    // A steady made-up answer, so nobody can find out which addresses have a login.
    const salt = createHmac("sha256", secret).update(email).digest().subarray(0, 16).toString("base64url");
    return c.json({ kdf: { alg: "argon2id", salt, m: 65536, t: 3, p: 1 } });
  });

  app.post("/auth/code", async (c) => {
    if (!codes) return bad(c, "This Koel does not send codes.");
    const b = await body(c);
    const email = cleanEmail(b.email);
    if (!email || !MAILABLE.test(email)) return bad(c, "Enter a valid email address.");
    if (!(await allow(db, `code:${clientIp(c)}`, 20, 3600_000)) || !(await allow(db, `code:${email}`, 3, 600_000)) || !(await allow(db, `codes:${email}`, 10, 24 * 3600_000))) return slow(c);
    const user = await userAt(email);
    try {
      await codes.send(b.over === true ? "erase" : "join", email, !!user && !!(await vaultOf(user.id)));
    } catch (err) {
      console.error("a code could not be sent:", (err as { code?: string }).code ?? (err as Error).name);
      return c.json({ error: "The email could not be sent. Try again in a minute." }, 502);
    }
    return c.json({ ok: true });
  });

  app.post("/auth/register", async (c) => {
    if (!(await allow(db, `register:${clientIp(c)}`, codes ? 30 : 10, 3600_000))) return slow(c);
    const b = await body(c);
    const email = cleanEmail(b.email);
    const made = sealed(b);
    if (!email || !made) return bad(c, "Something was missing. Try again.");
    if (codes) {
      const code = text(b.code, 10);
      if (!code) return c.json({ error: "Confirm your email address first.", code: "confirm" }, 400);
      const over = b.over === true;
      if (!(await codes.take(over ? "erase" : "join", email, code))) return bad(c, "That code is not right, or it is too old.");
      // The address is theirs. What an unfinished sign-up left there can go, and a whole login if they asked for that.
      const old = await userAt(email);
      if (old && (over || !(await vaultOf(old.id)))) await erase(old.id);
    }
    const auth = login.auth(c);
    const signUp = () => auth.api.signUpEmail({ body: { email, password: made.authKey, name: "" }, headers: headersOf(c), returnHeaders: true });
    let done: Awaited<ReturnType<typeof signUp>>;
    try {
      done = await signUp();
    } catch (err) {
      // Of two registrations at the same moment, the second fails on the row itself and not with this code.
      if (!isAPIError(err) || (!/ALREADY_EXISTS/.test(String(err.body?.code)) && !(await userAt(email)))) throw err;
      if (!(await unfinished(email))) return bad(c, "There is already a Koel login for that address. Sign in instead.", 409);
      done = await signUp();
    }
    const { id } = done.response.user;
    try {
      if (codes) await q.update(t.users).set({ emailVerified: true }).where(eq(t.users.id, id));
      await keep(id, made.row);
    } catch (err) {
      await q.delete(t.users).where(eq(t.users.id, id));
      throw err;
    }
    keepCookies(c, done.headers);
    return c.json({ version: 1 });
  });

  /** A registration that was cut off half way holds nothing, and must not keep the address taken for good. */
  const unfinished = async (email: string): Promise<boolean> => {
    const user = await userAt(email);
    if (!user || Date.now() - user.createdAt.getTime() < 60_000 || (await vaultOf(user.id))) return false;
    const ways = await q.select({ provider: t.logins.providerId }).from(t.logins).where(eq(t.logins.userId, user.id));
    if (ways.some((w) => w.provider !== "credential")) return false;
    await q.delete(t.users).where(eq(t.users.id, user.id));
    return true;
  };

  app.post("/auth/login", async (c) => {
    const b = await body(c);
    const email = cleanEmail(b.email);
    const authKey = text(b.authKey, 100);
    if (!email || !authKey) return bad(c, "Enter your email and master password.");
    if (!(await allow(db, `login:${clientIp(c)}`, 30, 900_000)) || !(await allow(db, `login:${email}`, 15, 900_000))) return slow(c);
    let done;
    try {
      done = await login.auth(c).api.signInEmail({ body: { email, password: authKey }, headers: headersOf(c), returnHeaders: true });
    } catch (err) {
      if (isAPIError(err) && err.statusCode < 500) return bad(c, "That email and master password do not match.", 401);
      throw err;
    }
    const vault = await vaultOf(done.response.user.id);
    if (!vault) return bad(c, "That email and master password do not match.", 401);
    keepCookies(c, done.headers);
    if (Math.random() < 0.05) void sweep(db).catch(() => {});
    return c.json({ wrapped: vault.wrapped, vault: vault.data, version: vault.version });
  });

  app.post("/auth/recover", async (c) => {
    const b = await body(c);
    const email = cleanEmail(b.email);
    const key = text(b.recoveryAuth, 100);
    if (!email || !key) return bad(c, "Enter your email and recovery key.");
    if (!(await allow(db, `recover:${clientIp(c)}`, 10, 900_000)) || !(await allow(db, `recover:${email}`, 10, 900_000))) return slow(c);
    const user = await userAt(email);
    const vault = user && (await vaultOf(user.id));
    if (!same(vault?.recoveryHash ?? hash("none"), hash(key)) || !vault) return bad(c, "That email and recovery key do not match.", 401);
    keepCookies(c, (await login.auth(c).api.openSession({ body: { userId: user.id }, headers: headersOf(c), returnHeaders: true })).headers);
    return c.json({ recoveryWrapped: vault.recoveryWrapped, vault: vault.data, version: vault.version });
  });

  app.post("/auth/password", async (c) => {
    const userId = await login.user(c);
    if (!userId) return signInFirst(c);
    if (!(await allow(db, `password:${userId}`, 10, 900_000))) return slow(c);
    const b = await body(c);
    const auth = login.auth(c);
    // A signed-in browser is not enough: prove the current password or the recovery key again.
    const recovery = text(b.recoveryAuth, 100);
    const byRecovery = !!recovery && same((await vaultOf(userId))?.recoveryHash ?? "", hash(recovery));
    if (!byRecovery && !(await proves(auth, userId, b.currentAuthKey))) return bad(c, "That is not your current master password.", 401);
    const authKey = text(b.authKey, 100);
    const wrapped = text(b.wrapped, 500);
    const nextRecovery = text(b.newRecoveryAuth, 100);
    const recoveryWrapped = text(b.newRecoveryWrapped, 500);
    if (!authKey || !wrapped || !b.kdf || !nextRecovery || !recoveryWrapped) return bad(c, "Something was missing. Try again.");
    const { internalAdapter, password } = await auth.$context;
    const next = await password.hash(authKey);
    // The two halves of a password change belong together: one without the other would lock the vault.
    await q.transaction(async (tx) => {
      await tx.update(t.vaults).set({ kdf: JSON.stringify(b.kdf), wrapped, recoveryHash: hash(nextRecovery), recoveryWrapped }).where(eq(t.vaults.userId, userId));
      await tx.update(t.logins).set({ password: next, updatedAt: new Date() }).where(and(eq(t.logins.userId, userId), eq(t.logins.providerId, "credential")));
    });
    await internalAdapter.deleteUserSessions(userId);
    login.forget(userId);
    keepCookies(c, (await auth.api.openSession({ body: { userId }, headers: headersOf(c), returnHeaders: true })).headers);
    return c.json({ ok: true });
  });

  app.post("/auth/logout", async (c) => {
    const userId = await login.user(c);
    const { headers } = await login.auth(c).api.signOut({ headers: headersOf(c), returnHeaders: true });
    if (userId) login.forget(userId);
    keepCookies(c, headers);
    return c.json({ ok: true });
  });

  app.post("/auth/delete", async (c) => {
    const userId = await login.user(c);
    if (!userId) return signInFirst(c);
    if (!(await allow(db, `password:${userId}`, 10, 900_000))) return slow(c);
    const auth = login.auth(c);
    if (!(await proves(auth, userId, (await body(c)).authKey))) return bad(c, "That is not your master password.", 401);
    const { headers } = await auth.api.signOut({ headers: headersOf(c), returnHeaders: true });
    await erase(userId);
    keepCookies(c, headers);
    return c.json({ ok: true });
  });

  /* Google */

  const viaGoogle = async (c: Context) => (await q.select({ id: t.logins.id, accountId: t.logins.accountId }).from(t.logins).where(and(eq(t.logins.userId, (await login.user(c)) ?? ""), eq(t.logins.providerId, "google"))))[0];

  /** Who this browser is signed in as, and what it needs to open the vault once the master password is typed. */
  app.get("/auth/me", async (c) => {
    const userId = await login.user(c);
    if (!userId) return signInFirst(c);
    const [user] = await q.select({ email: t.users.email }).from(t.users).where(eq(t.users.id, userId));
    const vault = await vaultOf(userId);
    return c.json({
      email: user.email, google: !!(await viaGoogle(c)),
      ...(vault ? { login: { kdf: JSON.parse(vault.kdf), wrapped: vault.wrapped, vault: vault.data, version: vault.version } } : {}),
    });
  });

  app.post("/auth/google", async (c) => {
    if (!login.google) return bad(c, "Google sign-in is not set up on this server.");
    if (!(await allow(db, `google:${clientIp(c)}`, 30, 900_000))) return slow(c);
    const back = { provider: "google", errorCallbackURL: "/app?signin=google" };
    const { api } = login.auth(c);
    const join = !!(await body(c)).join;
    if (join && !(await login.user(c))) return signInFirst(c);
    const { headers, response } = join
      ? await api.linkSocialAccount({ body: { ...back, callbackURL: "/app?signin=joined", errorCallbackURL: "/app?signin=joined" }, headers: headersOf(c), returnHeaders: true })
      : await api.signInSocial({ body: { ...back, callbackURL: "/app?signin=google" }, headers: headersOf(c), returnHeaders: true });
    keepCookies(c, headers);
    return c.json({ url: response.url });
  });

  app.delete("/auth/google", async (c) => {
    const userId = await login.user(c);
    if (!userId) return signInFirst(c);
    // Someone who has not picked a master password yet has no other way in.
    if (!(await vaultOf(userId))) return bad(c, "Choose a master password first.");
    await q.delete(t.logins).where(and(eq(t.logins.userId, userId), eq(t.logins.providerId, "google")));
    return c.json({ ok: true });
  });

  /** Google sends the browser back here. This is the only address of Better Auth's own that exists. */
  app.get("/auth/callback/google", (c) => login.auth(c).handler(c.req.raw));

  /** Someone who arrived through Google picks a master password. */
  app.post("/auth/setup", async (c) => {
    const userId = await login.user(c);
    if (!userId) return signInFirst(c);
    const made = sealed(await body(c));
    if (!made) return bad(c, "Something was missing. Try again.");
    if (await vaultOf(userId)) return bad(c, "This login already has a master password.", 409);
    const { internalAdapter, password } = await login.auth(c).$context;
    const credential = { password: await password.hash(made.authKey) };
    const old = await internalAdapter.findCredentialAccount(userId);
    if (old) await internalAdapter.updateAccount(old.id, credential);
    else await internalAdapter.linkAccount({ userId, providerId: "credential", accountId: userId, ...credential });
    await keep(userId, made.row);
    return c.json({ version: 1 });
  });

  /* The vault */

  app.get("/vault", async (c) => {
    const userId = await login.user(c);
    const row = userId && (await getVault(db, userId));
    if (!row) return signInFirst(c);
    if (row.version === Number(c.req.query("since") ?? 0)) return c.body(null, 204);
    return c.json(row);
  });

  app.put("/vault", async (c) => {
    const userId = await login.user(c);
    if (!userId) return signInFirst(c);
    const b = await body(c);
    const data = text(b.data, MAX_VAULT);
    if (!data) return bad(c, "The vault is too large to save.");
    const next = await putVault(db, userId, Number(b.base), data);
    if (next) return c.json({ version: next });
    return c.json(await getVault(db, userId), 409);
  });

  return app;
}
