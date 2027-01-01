import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { serve } from "@hono/node-server";
import { eq, like } from "drizzle-orm";
import { createApp } from "../server/app.ts";
import { envPostman, type Letter } from "../server/letters.ts";
import type { Db } from "../server/db/index.ts";
import * as k from "../shared/crypto.ts";
import { emptyVault } from "../shared/types.ts";
import { SMTPServer } from "smtp-server";
import { openTestDb } from "./support/world.ts";

let db: Db;
let base = "";
let server: ReturnType<typeof serve>;
let broken = false;
const letters: Letter[] = [];
const run = Date.now();
const address = (name: string) => `${name}-${run}@codes.example.com`;
const post = (path: string, data: object, cookie = "") => fetch(base + path, { method: "POST", headers: { "x-koel": "1", "content-type": "application/json", cookie }, body: JSON.stringify(data) });
const ask = (email: string, over = false) => post("/api/auth/code", { email, over });
const codeFor = (email: string) => letters.findLast((l) => l.to === email && /^\d{6}/.test(l.subject))?.subject.slice(0, 6) ?? "";
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

/** What the app sends when someone picks this password. */
async function login(password: string) {
  const kdf = k.newKdf();
  const { authKey, kek } = await k.deriveMaster(password, kdf);
  const raw = k.random(32);
  const s = await k.seal(kek, raw);
  const vault = await k.sealJson(await k.aesKey(raw), emptyVault());
  return { authKey, send: { kdf, authKey, wrapped: `${s.iv}.${s.ct}`, recoveryAuth: k.b64(k.random(32)), recoveryWrapped: `${s.iv}.${s.ct}`, vault } };
}

before(async () => {
  db = await openTestDb();
  const postman = async (l: Letter) => { if (broken) throw Object.assign(new Error("no"), { code: "ECONNECTION" }); letters.push(l); };
  const app = createApp({ mode: "web", db, secret: "test-secret-that-is-long-enough-for-anyone", publicUrl: "https://koel.example", postman });
  await new Promise<void>((done) => { server = serve({ fetch: app.fetch, port: 0 }, (info) => { base = `http://localhost:${info.port}`; done(); }); });
});
after(async () => {
  server.close();
  (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
  await db.q.delete(db.t.users).where(like(db.t.users.email, `%-${run}@codes.example.com`));
  await db.q.delete(db.t.verifications).where(like(db.t.verifications.identifier, `%-${run}@codes.example.com`));
  await db.close();
});

test("a login is only made with the code from the email", async () => {
  const email = address("new");
  const mine = await login("four random words here");
  assert.equal((await (await fetch(`${base}/api/config`)).json()).codes, true);
  const without = await post("/api/auth/register", { email, ...mine.send });
  assert.deepEqual([without.status, (await without.json()).code], [400, "confirm"]);
  assert.equal((await ask(email)).status, 200);
  const code = codeFor(email);
  assert.match(code, /^\d{6}$/);
  assert.equal((await post("/api/auth/register", { email, ...mine.send, code: wrong(code) })).status, 400);
  // Somebody else's code, and a code for something else, do not count.
  assert.equal((await post("/api/auth/register", { email: address("other"), ...mine.send, code })).status, 400);
  assert.equal((await post("/api/auth/register", { email, ...mine.send, code, over: true })).status, 400);
  assert.equal((await post("/api/auth/register", { email, ...mine.send, code })).status, 200);
  assert.equal((await post("/api/auth/register", { email, ...mine.send, code })).status, 400);
  const [row] = await db.q.select().from(db.t.users).where(eq(db.t.users.email, email));
  assert.equal(row.emailVerified, true);
  const kept = await db.q.select().from(db.t.verifications).where(like(db.t.verifications.identifier, `%${email}`));
  assert.equal(kept.length, 0);
});

test("asking for a taken address gives nothing away, and the email says so instead", async () => {
  const email = address("new");
  const [taken, free] = await Promise.all([ask(email), ask(address("free"))]);
  assert.deepEqual([taken.status, await taken.text()], [free.status, await free.text()]);
  const last = letters.findLast((l) => l.to === email)!;
  assert.equal(last.subject, "You already have a Koel login");
  assert.match(last.text, /https:\/\/koel\.example\/app/);
});

test("starting over replaces the login, and only with its own code", async () => {
  const email = address("lost");
  const old = await login("the password nobody knows");
  await ask(email);
  const first = await post("/api/auth/register", { email, ...old.send, code: codeFor(email) });
  const cookie = first.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  assert.equal((await fetch(`${base}/api/vault`, { headers: { "x-koel": "1", cookie } })).status, 200);
  await ask(email, true);
  const letter = letters.findLast((l) => l.to === email)!;
  assert.match(letter.text, /erases your Koel login/);
  assert.match(letter.html, /erases your Koel login/);
  const next = await login("a fresh start for me");
  assert.equal((await post("/api/auth/login", { email, authKey: old.authKey })).status, 200);
  assert.equal((await post("/api/auth/register", { email, ...next.send, code: codeFor(email), over: true })).status, 200);
  assert.equal((await post("/api/auth/login", { email, authKey: old.authKey })).status, 401);
  assert.equal((await post("/api/auth/login", { email, authKey: next.authKey })).status, 200);
  assert.equal((await fetch(`${base}/api/vault`, { headers: { "x-koel": "1", cookie } })).status, 401);
});

test("codes cannot be guessed, grow old, or be asked for without end", async () => {
  const email = address("guess");
  const mine = await login("four random words here");
  await ask(email);
  const code = codeFor(email);
  for (let i = 0; i < 5; i++) assert.equal((await post("/api/auth/register", { email, ...mine.send, code: wrong(code) })).status, 400);
  assert.equal((await post("/api/auth/register", { email, ...mine.send, code })).status, 400);
  await ask(email);
  await db.q.update(db.t.verifications).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(db.t.verifications.identifier, `code:join:${email}`));
  assert.equal((await post("/api/auth/register", { email, ...mine.send, code: codeFor(email) })).status, 400);
  assert.equal((await ask(email)).status, 200);
  assert.equal((await ask(email)).status, 429);
});

test("only one plain address is written to, and a mail service that is down is said plainly", async () => {
  const before = letters.length;
  for (const email of ["a<victim@example.com>", "a,b@example.com", "\"x\"@example.com", "a@example.com\r\nBcc:b", "nobody"]) assert.equal((await ask(email)).status, 400, email);
  assert.equal(letters.length, before);
  broken = true;
  const said: unknown[] = [];
  const error = console.error;
  console.error = (...x) => said.push(x);
  const res = await ask(address("down")).finally(() => { console.error = error; broken = false; });
  assert.equal(res.status, 502);
  assert.equal(JSON.stringify(said).includes("@"), false);
});

test("the email goes out through any mail service", async () => {
  let got = "";
  const smtp = new SMTPServer({ disabledCommands: ["STARTTLS"], allowInsecureAuth: true, onAuth: (a, _s, cb) => (a.password === "key" ? cb(null, { user: "x" }) : cb(new Error("no"))), onData: (s, _session, cb) => { s.on("data", (d: Buffer) => (got += d)); s.on("end", () => cb()); } });
  await new Promise<void>((done) => smtp.listen(0, "127.0.0.1", () => done()));
  const { port } = smtp.server.address() as { port: number };
  await envPostman({ KOEL_SMTP_URL: `smtp://resend:key@127.0.0.1:${port}`, KOEL_MAIL_FROM: "Koel <hello@koel.example>" })!({ to: "maya@example.com", subject: "123456 is your Koel code", text: "123456\n", html: "<p>123456</p>" });
  await new Promise<void>((done) => smtp.close(() => done()));
  for (const line of ["From: Koel <hello@koel.example>", "To: maya@example.com", "Subject: 123456 is your Koel code", "Auto-Submitted: auto-generated"]) assert.ok(got.includes(line), line);
});

test("without a mail service nobody is asked for a code", () => {
  assert.equal(envPostman({}), undefined);
  assert.equal(envPostman({ KOEL_SMTP_URL: "smtps://a:b@mail.example.com:465" }), undefined);
  assert.equal(typeof envPostman({ KOEL_SMTP_URL: "smtps://a:b@mail.example.com:465", KOEL_MAIL_FROM: "Koel <hello@example.com>" }), "function");
});
