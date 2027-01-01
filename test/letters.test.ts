import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { serve } from "@hono/node-server";
import { like } from "drizzle-orm";
import { createApp } from "../server/app.ts";
import type { Db } from "../server/db/index.ts";
import { hash } from "../server/http.ts";
import { deviceOf, type Letter, letters as write } from "../server/letters.ts";
import { setOAuthClients } from "../server/mail/oauth-token.ts";
import * as k from "../shared/crypto.ts";
import { emptyVault } from "../shared/types.ts";
import { openTestDb } from "./support/world.ts";

let db: Db;
let base = "";
let server: ReturnType<typeof serve>;
let broken = false;
const inbox: Letter[] = [];
const run = Date.now();
const address = (name: string) => `${name}-${run}@letters.example.com`;
const realFetch = globalThis.fetch;
let who = { sub: "", email: "" };
const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";

/** What arrived for this address since the last look. */
function mailFor(email: string): string[] {
  const mine = inbox.filter((l) => l.to === email);
  for (const l of mine) inbox.splice(inbox.indexOf(l), 1);
  return mine.map((l) => l.subject.replace(/^\d{6}/, "000000"));
}

class Browser {
  jar = new Map<string, string>();
  async go(method: string, path: string, data?: unknown): Promise<Response> {
    const res = await realFetch(base + path, {
      method, redirect: "manual", body: data === undefined ? undefined : JSON.stringify(data),
      headers: { "x-koel": "1", "user-agent": FIREFOX, "content-type": "application/json", cookie: [...this.jar].map(([a, b]) => `${a}=${b}`).join("; ") },
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      if (/max-age=0/i.test(line)) this.jar.delete(pair.slice(0, at));
      else this.jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return res;
  }
  async google(account: { sub: string; email: string }, join = false): Promise<void> {
    const url = new URL((await (await this.go("POST", "/api/auth/google", { join })).json()).url);
    who = account;
    assert.equal((await this.go("GET", `/api/auth/callback/google?${new URLSearchParams({ code: "one-time", state: url.searchParams.get("state")! })}`)).status, 302);
  }
}

async function keys(password: string) {
  const kdf = k.newKdf();
  const { authKey, kek } = await k.deriveMaster(password, kdf);
  const raw = k.random(32);
  const s = await k.seal(kek, raw);
  const recoveryAuth = k.b64(k.random(32));
  return { authKey, raw, recoveryAuth, wrapped: `${s.iv}.${s.ct}`, kdf, send: { kdf, authKey, wrapped: `${s.iv}.${s.ct}`, recoveryAuth, recoveryWrapped: `${s.iv}.${s.ct}`, vault: await k.sealJson(await k.aesKey(raw), emptyVault()) } };
}
const swap = (n: Awaited<ReturnType<typeof keys>>) => ({ kdf: n.kdf, authKey: n.authKey, wrapped: n.wrapped, newRecoveryAuth: n.recoveryAuth, newRecoveryWrapped: n.wrapped });

async function join(email: string, password = "four random words here") {
  const mine = await keys(password);
  const b = new Browser();
  await b.go("POST", "/api/auth/code", { email });
  const code = inbox.findLast((l) => l.to === email)!.subject.slice(0, 6);
  assert.equal((await b.go("POST", "/api/auth/register", { email, ...mine.send, code })).status, 200);
  assert.deepEqual(mailFor(email), ["000000 is your Koel code", "Welcome to Koel"]);
  return { b, mine };
}

before(async () => {
  setOAuthClients({ google: { id: "test-client", secret: "test-secret" } });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://oauth2.googleapis.com/token")) return realFetch(input as string, init);
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    return Response.json({ access_token: "a", expires_in: 3600, token_type: "Bearer", scope: "openid email profile", id_token: `${part({ alg: "RS256" })}.${part({ iss: "https://accounts.google.com", aud: "test-client", iat: now, exp: now + 3600, email_verified: true, ...who })}.eA` });
  }) as typeof fetch;
  db = await openTestDb();
  const postman = async (l: Letter) => { if (broken) throw Object.assign(new Error("no"), { code: "ECONNECTION" }); inbox.push(l); };
  // Waited for here, so that a test can look as soon as it has its answer.
  const app = createApp({ mode: "web", db, secret: "test-secret-that-is-long-enough-for-anyone", postman, later: (work) => work });
  await new Promise<void>((done) => { server = serve({ fetch: app.fetch, port: 0 }, (info) => { base = `http://localhost:${info.port}`; done(); }); });
});
after(async () => {
  globalThis.fetch = realFetch;
  setOAuthClients({});
  server.close();
  (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
  await db.q.delete(db.t.users).where(like(db.t.users.email, `%-${run}@letters.example.com`));
  await db.close();
});

test("signing in is only news on a device that was not used before", async () => {
  const email = address("device");
  const { b, mine } = await join(email);
  const enter = (x: Browser, authKey = mine.authKey) => x.go("POST", "/api/auth/login", { email, authKey });
  await b.go("POST", "/api/auth/logout");
  assert.equal((await enter(b)).status, 200);
  assert.deepEqual(mailFor(email), []);
  const other = new Browser();
  assert.equal((await enter(other, "wrong")).status, 401);
  assert.deepEqual(mailFor(email), []);
  assert.equal((await enter(other)).status, 200);
  const [letter] = inbox.filter((l) => l.to === email);
  assert.equal(letter.subject, "New sign-in to your Koel login");
  assert.match(letter.text, /With: Firefox on Windows\nWhen: .* UTC/);
  mailFor(email);
  assert.equal((await enter(other)).status, 200);
  assert.deepEqual(mailFor(email), []);
  // The mark of one login does not speak for another one, and none can be made up.
  const second = address("device2");
  const two = await join(second);
  const mark = other.jar.get("koel.device")!;
  const fake = new Browser();
  fake.jar.set("koel.device", mark);
  await fake.go("POST", "/api/auth/login", { email: second, authKey: two.mine.authKey });
  assert.deepEqual(mailFor(second), ["New sign-in to your Koel login"]);
  assert.equal(fake.jar.get("koel.device")!.split(".").length, 2);
});

test("a new password, a new recovery key and a reset are each said once", async () => {
  const email = address("password");
  const { b, mine } = await join(email);
  const next = await keys("another four random words");
  assert.equal((await b.go("POST", "/api/auth/password", { ...swap(next), currentAuthKey: mine.authKey })).status, 200);
  assert.deepEqual(mailFor(email), ["Your Koel master password was changed"]);
  const again = await keys("another four random words");
  assert.equal((await b.go("POST", "/api/auth/password", { ...swap(again), currentAuthKey: next.authKey, keyOnly: true })).status, 200);
  assert.deepEqual(mailFor(email), ["You have a new Koel recovery key"]);
  assert.equal((await b.go("POST", "/api/auth/password", { ...swap(again), currentAuthKey: "wrong" })).status, 401);
  assert.deepEqual(mailFor(email), []);

  const lost = new Browser();
  assert.equal((await lost.go("POST", "/api/auth/recover", { email, recoveryAuth: mine.recoveryAuth })).status, 401);
  assert.deepEqual(mailFor(email), []);
  assert.equal((await lost.go("POST", "/api/auth/recover", { email, recoveryAuth: again.recoveryAuth })).status, 200);
  assert.deepEqual(mailFor(email), ["Your Koel password was reset with your recovery key"]);
  const last = await keys("the last four words");
  assert.equal((await lost.go("POST", "/api/auth/password", { ...swap(last), recoveryAuth: again.recoveryAuth })).status, 200);
  assert.deepEqual(mailFor(email), []);
  assert.equal((await lost.go("POST", "/api/auth/login", { email, authKey: last.authKey })).status, 200);
  assert.deepEqual(mailFor(email), []);
});

test("an agent that is let in is announced, under a name that cannot pass for anything else", async () => {
  const email = address("agent");
  const { b, mine } = await join(email);
  const made = await b.go("POST", "/api/agents", { name: "Claude <b>https://evil.example</b>", hash: `h${run}`, wrap: "x", scopes: ["read", "draft"], profiles: [] });
  assert.equal(made.status, 200);
  const letter = inbox.find((l) => l.to === email)!;
  assert.match(letter.text, /Read and search mail: Yes\nWrite drafts: Yes\nOrganise mail: No\nSend mail: No/);
  assert.equal(/https?:|<b>|\.example/.test(letter.subject + letter.html.replace(/^[^]*<h1/, "").replace(/<\/h1>[^]*$/, "")), false);
  mailFor(email);

  // The other way in, through the agent's own sign-in.
  const [me] = await db.q.select().from(db.t.users).where(like(db.t.users.email, email));
  const code = `code-${run}`;
  await db.q.insert(db.t.oauthCodes).values({ hash: hash(code), expiresAt: Date.now() + 60_000, payload: JSON.stringify({ userId: me.id, clientId: "c", redirectUri: "http://localhost/back", challenge: hash("verifier"), name: "Cursor", scopes: ["read"], profiles: [], wrap: await k.wrapFor(code, mine.raw) }) });
  const res = await realFetch(`${base}/oauth/token`, { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: "c", redirect_uri: "http://localhost/back", code_verifier: "verifier" }) });
  assert.equal(res.status, 200);
  assert.deepEqual(mailFor(email), ["Cursor can now use your mail in Koel"]);
});

test("Google sign-in is announced when it is added and taken away, and a start with Google gets a welcome", async () => {
  const email = address("joiner");
  const { b } = await join(email);
  await b.google({ sub: `a-${run}`, email: "elsewhere@example.com" }, true);
  assert.deepEqual(mailFor(email), ["You can now sign in to Koel with Google"]);
  const other = new Browser();
  await other.google({ sub: `a-${run}`, email: "elsewhere@example.com" });
  assert.deepEqual(mailFor(email), ["New sign-in to your Koel login"]);
  await other.google({ sub: `a-${run}`, email: "elsewhere@example.com" });
  assert.deepEqual(mailFor(email), []);
  for (let i = 0; i < 2; i++) await b.go("DELETE", "/api/auth/google");
  assert.deepEqual(mailFor(email), ["Google sign-in was removed from your Koel login"]);

  const fresh = address("fresh");
  const c = new Browser();
  await c.google({ sub: `b-${run}`, email: fresh });
  assert.deepEqual(mailFor(fresh), []);
  assert.equal((await c.go("POST", "/api/auth/setup", (await keys("four random words here")).send)).status, 200);
  assert.deepEqual(mailFor(fresh), ["Welcome to Koel"]);
});

test("starting over and leaving are said, and mail that does not go out stops nothing", async () => {
  const email = address("leaver");
  await join(email);
  const b = new Browser();
  await b.go("POST", "/api/auth/code", { email, over: true });
  const code = inbox.findLast((l) => l.to === email)!.subject.slice(0, 6);
  const mine = await keys("a fresh start for me");
  broken = true;
  const said: unknown[] = [];
  const error = console.error;
  console.error = (...x) => said.push(x);
  const made = await b.go("POST", "/api/auth/register", { email, ...mine.send, code, over: true }).finally(() => { console.error = error; broken = false; });
  assert.equal(made.status, 200);
  assert.equal(said.length, 1);
  assert.equal(JSON.stringify(said).includes("@"), false);
  mailFor(email);
  assert.equal((await b.go("POST", "/api/auth/delete", { authKey: mine.authKey })).status, 200);
  assert.deepEqual(mailFor(email), ["Your Koel login is deleted"]);
});

test("every letter reads well without pictures, and none of them lets anybody in", () => {
  for (const home of ["", "https://koel.email", "https://mail.example.org"]) {
    const w = write(home);
    const to = "maya@example.com";
    const all = [w.welcome(to), w.welcome(to, true), w.code(to, "123456"), w.erase(to, "123456"), w.taken(to), w.password(to), w.newKey(to), w.reset(to), w.device(to, "Firefox on Linux", "1 January 2027 at 10:00 UTC"), w.agent(to, "Claude", ["read"]), w.google(to, true), w.google(to, false), w.gone(to)];
    assert.equal(new Set(all.map((l) => l.subject)).size, all.length);
    for (const l of all) {
      assert.ok(l.subject.length < 60, l.subject);
      assert.equal(/undefined|null|NaN/.test(l.html + l.text + l.subject), false, l.subject);
      for (const [, url] of l.html.matchAll(/(?:href|src)="([^"]*)"/g)) assert.match(url, home ? new RegExp(`^${home}(/app|/privacy|/security|/icon-192\\.png|/mail/(moon|key|lock|gone)\\.png)?$`) : /^$/);
      for (const [img] of l.html.matchAll(/<img[^>]*>/g)) assert.match(img, / alt=""/);
      if (home !== "https://koel.email") assert.equal((l.html + l.text).includes("koel.email"), false);
    }
  }
});

test("a browser is called by its name", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";
  assert.equal(deviceOf(`${mac} Chrome/140.0.0.0 Safari/537.36`), "Chrome on a Mac");
  assert.equal(deviceOf(`${mac} Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0`), "Edge on a Mac");
  assert.equal(deviceOf("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1"), "Safari on an iPhone");
  assert.equal(deviceOf("Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"), "Chrome on Android");
  assert.match(deviceOf("node"), /not a browser/);
  assert.match(deviceOf(), /not a browser/);
});
