/** Each test here is a way things once could go wrong, found by a security review. */
import assert from "node:assert/strict";
import { createServer, type Server, type Socket } from "node:net";
import { after, before, test } from "node:test";
import { serve } from "@hono/node-server";
import { eq } from "drizzle-orm";
import { createApp } from "../server/app.ts";
import type { Db } from "../server/db/index.ts";
import { senderCheck } from "../server/mail/authres.ts";
import { setAllowPrivate } from "../server/mail/guard.ts";
import { closeAll } from "../server/mail/pool.ts";
import { htmlToText, makeSnippet } from "../server/mail/text.ts";
import * as k from "../shared/crypto.ts";
import { emptyVault, type MailAccess, type Outgoing } from "../shared/types.ts";
import { access, openTestDb, startSmtp, user } from "./support/world.ts";

let db: Db;
let base = "";
let server: ReturnType<typeof serve>;
let smtp: Awaited<ReturnType<typeof startSmtp>>;
const open: Server[] = [];
const me = user("safety");
const people: string[] = [];

/** A plain server that says what it is told to, and remembers what it heard. */
async function talker(hello: string, answer: (line: string, socket: Socket) => string | void): Promise<{ port: number; heard: string[] }> {
  const heard: string[] = [];
  const s = createServer((socket) => {
    socket.on("error", () => {});
    socket.write(hello);
    let rest = "";
    socket.on("data", (d) => {
      const lines = (rest + d.toString("latin1")).split("\r\n");
      rest = lines.pop()!;
      for (const line of lines) {
        heard.push(line);
        const out = answer(line, socket);
        if (out) socket.write(out);
      }
    });
  });
  open.push(s);
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  return { port: (s.address() as { port: number }).port, heard };
}

/** A new login, as the app makes one. Returns a way to ask for things as that person. */
async function person(name: string) {
  const email = `${name}-${Date.now()}@example.com`;
  people.push(email);
  const kdf = k.newKdf();
  const { authKey, kek } = await k.deriveMaster("a long enough password", kdf);
  const recovery = await k.deriveRecovery(k.newRecoveryKey());
  const vaultKey = k.random(32);
  const pack = async (key: CryptoKey) => { const s = await k.seal(key, vaultKey); return `${s.iv}.${s.ct}`; };
  let cookie = "";
  const post = (path: string, data: unknown) => fetch(base + path, { method: "POST", body: JSON.stringify(data), headers: { "content-type": "application/json", "x-magpie": "1", cookie } });
  const res = await post("/api/auth/register", { email, kdf, authKey, wrapped: await pack(kek), recoveryAuth: recovery.authKey, recoveryWrapped: await pack(recovery.kek), vault: await k.sealJson(await k.aesKey(vaultKey), emptyVault()) });
  assert.equal(res.status, 200);
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return { post, cookie };
}

before(async () => {
  setAllowPrivate(true);
  smtp = await startSmtp();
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
  closeAll();
  server.close();
  (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
  for (const s of open) s.close();
  await smtp.close();
  for (const email of people) await db.q.delete(db.t.users).where(eq(db.t.users.email, email));
  await db.close();
});

const letter = (to: string, id: string): Outgoing => ({ from: { name: "Me", email: me }, to: [{ name: "", email: to }], cc: [], bcc: [], subject: "Once", text: "Only once", html: "", attachments: [], messageId: id });

test("a server that hides its encryption never hears the password", async () => {
  const p = await person("strip");
  const imap = await talker("* OK ready\r\n", (line) => {
    const [tag, word] = line.split(" ");
    if (/^capability$/i.test(word)) return `* CAPABILITY IMAP4rev1 AUTH=PLAIN AUTH=LOGIN\r\n${tag} OK done\r\n`;
    return `${tag} OK done\r\n`;
  });
  const mail = await talker("220 ready\r\n", (line) => (/^ehlo/i.test(line) ? "250-here\r\n250 AUTH PLAIN LOGIN\r\n" : /^starttls/i.test(line) ? "502 not here\r\n" : "250 ok\r\n"));
  const own = access(me);
  const res = await p.post("/api/mail/folders", { access: { ...own, imap: { host: "localhost", port: imap.port, security: "starttls" } } });
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /encrypted connection/);
  const out = await p.post("/api/mail/send", { access: { ...own, smtp: { host: "localhost", port: mail.port, security: "starttls" } }, message: letter(user("x"), "strip@test") });
  assert.equal(out.ok, false);
  for (const { heard } of [imap, mail]) {
    assert.ok(heard.length > 0);
    assert.equal(heard.some((l) => /login|authenticate|^auth /i.test(l)), false, heard.join(" | "));
  }
});

test("the same message sent twice goes out once, even at the same moment", async () => {
  const p = await person("twice");
  const to = user("twice");
  const id = `${Date.now()}@test`;
  const send = (messageId: string) => p.post("/api/mail/send", { access: access(me, smtp.port), message: letter(to, messageId), fileSent: false });
  const both = await Promise.all([send(id), send(id)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const again = await send(id);
  assert.equal(again.status, 200);
  assert.equal((await again.json()).messageId, id);
  assert.equal(smtp.sent.filter((s) => s.to[0] === to).length, 1);
  // Someone else's message with the same id is someone else's.
  const other = await person("other");
  assert.equal((await other.post("/api/mail/send", { access: access(me, smtp.port), message: letter(to, id), fileSent: false })).status, 200);
  assert.equal(smtp.sent.filter((s) => s.to[0] === to).length, 2);
});

test("a refused message may be tried again, one that vanished may not", async () => {
  const p = await person("lost");
  let mode: "refuse" | "vanish" = "refuse";
  let taken = 0;
  let data = false;
  const mail = await talker("220 ready\r\n", (line, socket) => {
    if (data) {
      if (line !== ".") return;
      data = false;
      taken++;
      if (mode === "refuse") return "554 no thanks\r\n";
      return void socket.destroy();
    }
    if (/^ehlo/i.test(line)) return "250-here\r\n250 AUTH PLAIN\r\n";
    if (/^auth/i.test(line)) return "235 ok\r\n";
    if (/^data/i.test(line)) { data = true; return "354 go\r\n"; }
    return "250 ok\r\n";
  });
  const send = async (id: string) => {
    const res = await p.post("/api/mail/send", { access: access(me, mail.port), message: letter(user("lost"), id), fileSent: false });
    return { status: res.status, ...(await res.json()) };
  };
  assert.match((await send("a@lost")).error, /no thanks/);
  assert.match((await send("a@lost")).error, /no thanks/);
  assert.equal(taken, 2);
  mode = "vanish";
  assert.equal((await send("b@lost")).code, "unsure");
  assert.equal((await send("b@lost")).code, "sending");
  assert.equal(taken, 3);
});

test("no address can be used to guess a mailbox password for long", async () => {
  const p = await person("guess");
  const attempt = (pass: string) => {
    const a: MailAccess = access(me);
    return p.post("/api/mail/folders", { access: { ...a, auth: { type: "password", user: me, pass } } });
  };
  // The right password works, and an old one asked again and again by a forgotten device counts as one guess.
  assert.equal((await attempt("magpie-test")).status, 200);
  // Failures are sent together, because Dovecot answers each one slowly on purpose.
  const first = await Promise.all(Array.from({ length: 26 }, (_, i) => attempt(`wrong-${i}`)));
  assert.ok(first.every((r) => r.status === 401 || r.status === 429), first.map((r) => r.status).join());
  const then = await attempt("magpie-test");
  assert.equal(then.status, 429);
  assert.match((await then.json()).error, /wrong passwords/);
});

test("only the cookie that was checked counts, and requests have a size", async () => {
  const p = await person("cookie");
  const whoami = (cookie: string) => fetch(`${base}/api/mail/folders`, { method: "POST", body: JSON.stringify({ access: access(me) }), headers: { "content-type": "application/json", "x-magpie": "1", cookie } }).then((r) => r.status);
  assert.equal(await whoami(p.cookie), 200);
  const value = p.cookie.split("magpie.session_token=")[1].split(";")[0];
  assert.equal(await whoami(`evil-magpie.session_token=${value}`), 401);
  const big = "x".repeat(70 * 1024);
  for (const path of ["/oauth/register", "/oauth/token", "/oauth/revoke"]) assert.equal((await fetch(base + path, { method: "POST", body: big, headers: { "content-type": "application/json" } })).status, 413, path);
  assert.equal((await fetch(`${base}/mcp`, { method: "POST", body: "x".repeat(13 * 1024 * 1024), headers: { "content-type": "application/json" } })).status, 413);
});

test("mail made to be slow is read as fast as any other", () => {
  const n = 200_000;
  const nasty: Record<string, string> = {
    spaces: `a${" ".repeat(n)}b`, tabs: `${"\t".repeat(n)}x\n`, anchors: "<a href=http://x".repeat(n / 10), opened: "<a href=\"http://x\">".repeat(n / 10),
    comments: "<!--".repeat(n / 4), styles: "<style>".repeat(n / 7), closed: "<style></style".repeat(n / 14), brackets: "<".repeat(n), lines: "<br> ".repeat(n / 5),
  };
  for (const [name, text] of Object.entries(nasty)) {
    const start = performance.now();
    htmlToText(text);
    makeSnippet(text, true);
    makeSnippet(text, false);
    assert.ok(performance.now() - start < 1000, `${name} took ${Math.round(performance.now() - start)} ms`);
  }
  for (const [name, text] of Object.entries({ parens: "(".repeat(n), pairs: "()".repeat(n / 2), nested: "(".repeat(n / 2) + ")".repeat(n / 2), quotes: '"\\'.repeat(n / 2) })) {
    const start = performance.now();
    senderCheck(Buffer.from(`Authentication-Results: mx.google.com; ${text}\r\n\r\n`), "imap.gmail.com", "a@github.com");
    assert.ok(performance.now() - start < 1000, `${name} took ${Math.round(performance.now() - start)} ms`);
  }
});

test("HTML turned into text still reads well", () => {
  assert.equal(htmlToText('<head><title>No</title></head><p>Hi <b>there</b>,</p><p>See <a href="https://example.com/a?b=1&amp;c=2">the plan</a>.</p><ul><li>One</li><li>Two</li></ul><!-- hidden --><style>p{}</style>Bye'), "Hi there,\nSee the plan (https://example.com/a?b=1&c=2).\n\n- One\n- Two\nBye");
  assert.equal(htmlToText('<a href="https://example.com">https://example.com</a>'), "https://example.com");
  assert.equal(htmlToText("1 < 2 and <3"), "1 < 2 and <3");
});
