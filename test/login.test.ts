import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { serve } from "@hono/node-server";
import { eq } from "drizzle-orm";
import { createApp } from "../server/app.ts";
import type { Db } from "../server/db/index.ts";
import { setOAuthClients } from "../server/mail/oauth-token.ts";
import * as k from "../shared/crypto.ts";
import { emptyVault } from "../shared/types.ts";
import { openTestDb } from "./support/world.ts";

let db: Db;
let base = "";
let server: ReturnType<typeof serve>;
const realFetch = globalThis.fetch;
const run = Date.now();
const address = (name: string) => `${name}-${run}@example.com`;

/** A browser: it keeps cookies, and sends them back. */
class Browser {
  jar = new Map<string, string>();
  async go(method: string, path: string, data?: unknown): Promise<Response> {
    const res = await realFetch(path.startsWith("http") ? path : base + path, {
      method, redirect: "manual", body: data === undefined ? undefined : JSON.stringify(data),
      headers: { "x-koel": "1", "content-type": "application/json", cookie: [...this.jar].map(([a, b]) => `${a}=${b}`).join("; ") },
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      if (/max-age=0/i.test(line)) this.jar.delete(pair.slice(0, at));
      else this.jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return res;
  }
  /** Sign in at a stand-in Google as this account, and follow the way back. */
  async google(account: { sub: string; email: string }, join = false): Promise<Response> {
    const start = await this.go("POST", "/api/auth/google", { join });
    assert.equal(start.status, 200);
    const url = new URL((await start.json()).url);
    assert.equal(url.host, "accounts.google.com");
    assert.equal(url.searchParams.get("redirect_uri"), `${base}/api/auth/callback/google`);
    assert.deepEqual(url.searchParams.get("scope")!.split(" ").sort(), ["email", "openid", "profile"]);
    assert.equal(url.searchParams.get("include_granted_scopes"), null);
    who = account;
    return this.go("GET", `/api/auth/callback/google?${new URLSearchParams({ code: "one-time", state: url.searchParams.get("state")! })}`);
  }
}
let who = { sub: "", email: "" };

before(async () => {
  setOAuthClients({ google: { id: "test-client", secret: "test-secret" } });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://oauth2.googleapis.com/token")) return realFetch(input as string, init);
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: "https://accounts.google.com", aud: "test-client", iat: now, exp: now + 3600, email_verified: true, name: "Secret Name", picture: "https://example.com/face.png", ...who };
    return Response.json({ access_token: "google-access", refresh_token: "google-refresh", expires_in: 3600, token_type: "Bearer", scope: "openid email profile", id_token: `${part({ alg: "RS256", kid: "x" })}.${part(claims)}.${Buffer.from("x").toString("base64url")}` });
  }) as typeof fetch;
  db = await openTestDb();
  const app = createApp({ mode: "web", db, secret: "test-secret-that-is-long-enough-for-anyone" });
  await new Promise<void>((done) => {
    server = serve({ fetch: app.fetch, port: 0 }, (info) => {
      base = `http://localhost:${info.port}`;
      done();
    });
  });
});
after(async () => {
  globalThis.fetch = realFetch;
  setOAuthClients({});
  server.close();
  (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
  for (const name of ["first", "taken", "joiner", "forgetful"]) await db.q.delete(db.t.users).where(eq(db.t.users.email, address(name)));
  await db.close();
});

/** What the app makes on the device from a master password. */
async function choose(password: string, vaultKey = k.random(32)) {
  const kdf = k.newKdf();
  const { authKey, kek } = await k.deriveMaster(password, kdf);
  const recoveryKey = k.newRecoveryKey();
  const recovery = await k.deriveRecovery(recoveryKey);
  const pack = async (key: CryptoKey) => { const s = await k.seal(key, vaultKey); return `${s.iv}.${s.ct}`; };
  return { vaultKey, recoveryKey, authKey, send: { kdf, authKey, wrapped: await pack(kek), recoveryAuth: recovery.authKey, recoveryWrapped: await pack(recovery.kek), vault: await k.sealJson(await k.aesKey(vaultKey), emptyVault()) } };
}

test("start with Google, choose a master password, and come back either way", async () => {
  const b = new Browser();
  const back = await b.google({ sub: "g-1", email: address("first") });
  assert.equal(back.status, 302);
  assert.equal(back.headers.get("location"), "/app?signin=google");
  assert.match(back.headers.getSetCookie().find((c) => c.includes("session_token"))!, /HttpOnly.*SameSite=Strict/i);
  assert.deepEqual(await (await b.go("GET", "/api/auth/me")).json(), { email: address("first"), google: true });
  // Being signed in is not enough to have a vault.
  assert.equal((await b.go("GET", "/api/vault")).status, 401);
  assert.equal((await b.go("DELETE", "/api/auth/google")).status, 400);

  const mine = await choose("four quiet random words");
  assert.equal((await b.go("POST", "/api/auth/setup", mine.send)).status, 200);
  assert.equal((await b.go("POST", "/api/auth/setup", mine.send)).status, 409);

  const again = new Browser();
  await again.google({ sub: "g-1", email: address("first") });
  const me = await (await again.go("GET", "/api/auth/me")).json();
  const { kek } = await k.deriveMaster("four quiet random words", me.login.kdf);
  const [iv, ct] = me.login.wrapped.split(".");
  assert.deepEqual(await k.open(kek, { iv, ct }), mine.vaultKey);
  assert.equal((await new Browser().go("POST", "/api/auth/login", { email: address("first"), authKey: mine.authKey })).status, 200);

  // Only which Google account it was. No tokens, name or picture.
  const dump = JSON.stringify([await db.q.select().from(db.t.users), await db.q.select().from(db.t.logins)]);
  for (const secret of ["google-access", "google-refresh", "Secret Name", "face.png", mine.authKey]) assert.equal(dump.includes(secret), false, secret);
});

test("two registrations for one address at the same moment: one gets it, the other is told", async () => {
  const both = await Promise.all([choose("the quick one"), choose("the quicker one")]);
  const told: string[] = [];
  const { error } = console;
  console.error = (...parts) => void told.push(parts.map(String).join(" "));
  const answers = await Promise.all(both.map((x) => new Browser().go("POST", "/api/auth/register", { email: address("race"), ...x.send }))).finally(() => { console.error = error; });
  assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409]);
  const winner = both[answers.findIndex((r) => r.status === 200)];
  assert.equal((await new Browser().go("POST", "/api/auth/login", { email: address("race"), authKey: winner.authKey })).status, 200);
  assert.equal(told.join("\n").includes(address("race")), false, "the log names nobody");
});

test("Google never opens a login that somebody else made with the same address", async () => {
  const mine = await choose("first come first served");
  assert.equal((await new Browser().go("POST", "/api/auth/register", { email: address("taken"), ...mine.send })).status, 200);
  const b = new Browser();
  const back = await b.google({ sub: "g-2", email: address("taken") });
  assert.match(back.headers.get("location")!, /^\/app\?signin=google&error=/);
  assert.equal((await b.go("GET", "/api/auth/me")).status, 401);
});

test("add Google to a login from inside it, use it, and take it away", async () => {
  const mine = await choose("adding a second door");
  const b = new Browser();
  assert.equal((await new Browser().go("POST", "/api/auth/google", { join: true })).status, 401);
  await b.go("POST", "/api/auth/register", { email: address("joiner"), ...mine.send });
  const back = await b.google({ sub: "g-3", email: "another-address@example.com" }, true);
  assert.equal(back.headers.get("location"), "/app?signin=joined");
  const other = new Browser();
  await other.google({ sub: "g-3", email: "another-address@example.com" });
  assert.equal((await (await other.go("GET", "/api/auth/me")).json()).email, address("joiner"));
  assert.equal((await b.go("DELETE", "/api/auth/google")).status, 200);
  assert.equal((await (await b.go("GET", "/api/auth/me")).json()).google, false);
});

test("the recovery key sets a new password and signs every other device out", async () => {
  const mine = await choose("this one will be forgotten");
  const email = address("forgetful");
  const old = new Browser();
  await old.go("POST", "/api/auth/register", { email, ...mine.send });
  assert.equal((await old.go("GET", "/api/vault")).status, 200);

  const b = new Browser();
  const recovery = await k.deriveRecovery(mine.recoveryKey);
  assert.equal((await b.go("POST", "/api/auth/recover", { email, recoveryAuth: (await k.deriveRecovery(k.newRecoveryKey())).authKey })).status, 401);
  const got = await (await b.go("POST", "/api/auth/recover", { email, recoveryAuth: recovery.authKey })).json();
  const [iv, ct] = got.recoveryWrapped.split(".");
  const raw = await k.open(recovery.kek, { iv, ct });
  assert.deepEqual(raw, mine.vaultKey);

  const next = await choose("a brand new password", raw);
  const { vault: _, recoveryAuth, recoveryWrapped, ...rest } = next.send;
  const change = { ...rest, newRecoveryAuth: recoveryAuth, newRecoveryWrapped: recoveryWrapped };
  assert.equal((await b.go("POST", "/api/auth/password", change)).status, 401);
  assert.equal((await b.go("POST", "/api/auth/password", { ...change, recoveryAuth: recovery.authKey })).status, 200);
  assert.equal((await old.go("GET", "/api/vault")).status, 401);
  assert.equal((await b.go("GET", "/api/vault")).status, 200);
  assert.equal((await new Browser().go("POST", "/api/auth/login", { email, authKey: mine.authKey })).status, 401);
  assert.equal((await new Browser().go("POST", "/api/auth/login", { email, authKey: next.authKey })).status, 200);

  // Changing it from the settings asks for the current one.
  const third = await choose("and changed once more", raw);
  const again = { kdf: third.send.kdf, authKey: third.authKey, wrapped: third.send.wrapped, newRecoveryAuth: third.send.recoveryAuth, newRecoveryWrapped: third.send.recoveryWrapped };
  assert.equal((await b.go("POST", "/api/auth/password", { ...again, currentAuthKey: mine.authKey })).status, 401);
  assert.equal((await b.go("POST", "/api/auth/password", { ...again, currentAuthKey: next.authKey })).status, 200);

  assert.equal((await b.go("POST", "/api/auth/delete", { authKey: next.authKey })).status, 401);
  assert.equal((await b.go("POST", "/api/auth/delete", { authKey: third.authKey })).status, 200);
  assert.equal((await b.go("GET", "/api/auth/me")).status, 401);
  assert.equal((await db.q.select().from(db.t.users).where(eq(db.t.users.email, email))).length, 0);
});

test("signing out ends the session, and Better Auth's own addresses do not exist", async () => {
  const b = new Browser();
  await b.google({ sub: "g-1", email: address("first") });
  const cookie = new Map(b.jar);
  assert.equal((await b.go("POST", "/api/auth/logout", {})).status, 200);
  b.jar = cookie;
  assert.equal((await b.go("GET", "/api/auth/me")).status, 401);
  for (const [method, path] of [["POST", "sign-up/email"], ["GET", "get-session"], ["POST", "change-password"], ["POST", "sign-in/social"], ["GET", "error"]]) assert.equal((await b.go(method, `/api/auth/${path}`, method === "POST" ? {} : undefined)).status, 404, path);
});
