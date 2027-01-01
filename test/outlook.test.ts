import assert from "node:assert/strict";
import { type AddressInfo, createServer, type Server, type Socket } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import type { Hono } from "hono";
import { createApp } from "../server/app.ts";
import { setAllowPrivate } from "../server/mail/guard.ts";
import { setOAuthClients } from "../server/mail/oauth-token.ts";

/** Outlook's mail servers as they behave at times: the sign-in is good, and what comes after differs. */

type Mood = "gone" | "in" | "not connected" | "late" | "refused";
let moods: Mood[] = [];
let sends = true;
/** What Microsoft's sign-in answers first, before it is well again. */
let tokenTrouble: number[] = [];
let visits = 0;
let tokens = 0;
let n = 0;
let app: Hono;
let imap: Server;
let smtp: Server;
const realFetch = globalThis.fetch;

const lines = (socket: Socket, on: (line: string) => void) => {
  let held = "";
  socket.on("error", () => {});
  socket.on("data", (d) => {
    held += d;
    for (let i = held.indexOf("\r\n"); i >= 0; i = held.indexOf("\r\n")) {
      on(held.slice(0, i));
      held = held.slice(i + 2);
    }
  });
};
const listen = async (server: Server) => { await new Promise<void>((done) => server.listen(0, "127.0.0.1", done)); return server; };

before(async () => {
  imap = await listen(createServer((socket) => {
    visits++;
    const mood = moods.shift() ?? "in";
    const say = (s: string) => socket.write(`${s}\r\n`);
    if (mood === "gone") return socket.destroy();
    say("* OK The Microsoft Exchange IMAP4 service is ready.");
    lines(socket, (line) => {
      const [tag, cmd = ""] = line.split(" ");
      switch (cmd.toUpperCase()) {
        case "CAPABILITY": say("* CAPABILITY IMAP4rev1 AUTH=XOAUTH2 SASL-IR UIDPLUS NAMESPACE"); return say(`${tag} OK done`);
        case "AUTHENTICATE":
          if (mood === "refused") return say(`${tag} NO AUTHENTICATE failed.`);
          if (mood === "not connected") return say(`${tag} NO [Error="x"] User is authenticated but not connected.`);
          return say(`${tag} OK AUTHENTICATE completed.`);
        case "NAMESPACE":
          if (mood === "late") return say(`${tag} BAD User is authenticated but not connected.`);
          say('* NAMESPACE (("" "/")) NIL NIL'); return say(`${tag} OK done`);
        case "LIST": case "XLIST": say('* LIST (\\HasNoChildren) "/" INBOX'); return say(`${tag} OK done`);
        case "LOGOUT": say("* BYE"); say(`${tag} OK done`); return socket.end();
        default: return say(`${tag} OK done`);
      }
    });
  }));
  smtp = await listen(createServer((socket) => {
    const say = (s: string) => socket.write(`${s}\r\n`);
    say("220 smtp-mail.outlook.com ready");
    lines(socket, (line) => {
      if (/^EHLO/i.test(line)) { say("250-hello"); return say("250 AUTH LOGIN XOAUTH2"); }
      if (/^AUTH/i.test(line)) return say(sends ? "235 2.7.0 Authentication successful" : "535 5.7.139 Authentication unsuccessful, SmtpClientAuthentication is disabled for the Mailbox. Visit https://aka.ms/smtp_auth_disabled for more information.");
      if (/^QUIT/i.test(line)) { say("221 bye"); return socket.end(); }
      say("250 ok");
    });
  }));
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).startsWith("https://login.microsoftonline.com/")) return realFetch(input as string, init);
    const trouble = tokenTrouble.shift();
    if (trouble) return Response.json({ error: trouble === 400 ? "invalid_grant" : "busy" }, { status: trouble });
    tokens++;
    return Response.json({ access_token: `t${tokens}`, expires_in: 3600 });
  }) as typeof fetch;
  setAllowPrivate(true);
  setOAuthClients({ microsoft: { id: "koel" } });
  app = createApp({ mode: "desktop", db: null, secret: "test-secret-that-is-long-enough-for-anyone" });
});
after(() => {
  globalThis.fetch = realFetch;
  setAllowPrivate(false);
  setOAuthClients({});
  imap.close();
  smtp.close();
  setTimeout(() => process.exit(), 200).unref();
});
beforeEach(() => { moods = []; sends = true; tokenTrouble = []; visits = tokens = 0; });

const probe = async () => {
  const at = (s: Server) => ({ host: "127.0.0.1", port: (s.address() as AddressInfo).port, security: "none" });
  const access = { imap: at(imap), smtp: at(smtp), auth: { type: "oauth", provider: "microsoft", user: "ana@outlook.com", refresh: `r${++n}`, client: "koel" } };
  const res = await app.request("/api/mail/probe", { method: "POST", headers: { "x-koel": "1", "content-type": "application/json" }, body: JSON.stringify({ access }) });
  return [res.status, (await res.json()) as { code?: string; said?: string; mute?: string; folders?: { path: string }[] }] as const;
};

test("a server that turns a good sign-in away is not the last word", async () => {
  moods = ["not connected", "late", "not connected"];
  const [status, got] = await probe();
  assert.deepEqual([status, got.folders?.map((f) => f.path), got.mute], [200, ["INBOX"], undefined]);
  assert.equal(visits, 4);
});

test("a mailbox that stays shut says so, in Microsoft's words, and not that the sign-in was wrong", async () => {
  moods = Array(20).fill("not connected");
  const [status, got] = await probe();
  assert.deepEqual([status, got.code, got.said], [403, "closed", "User is authenticated but not connected."]);
  assert.equal(visits, 6);
});

test("a try that never gets there does not hide what Microsoft said", async () => {
  moods = ["not connected", "gone", "not connected", "gone", "gone", "gone"];
  const [status, got] = await probe();
  assert.deepEqual([status, got.code, got.said, visits], [403, "closed", "User is authenticated but not connected.", 6]);
  moods = ["not connected", "gone"];
  assert.equal((await probe())[0], 200);
});

test("a refused sign-in is tried once more with a new token, and then told", async () => {
  moods = ["refused"];
  assert.equal((await probe())[0], 200);
  assert.ok(tokens >= 2);
  visits = 0;
  moods = ["refused", "refused", "refused"];
  const [status, got] = await probe();
  assert.deepEqual([status, got.code, got.said, visits], [401, "auth", "AUTHENTICATE failed.", 2]);
});

test("a server that cannot be reached for a moment gets two more tries, and is then called unreachable, not wrong", async () => {
  moods = ["gone", "gone"];
  assert.deepEqual([(await probe())[0], visits >= 3], [200, true]);
  visits = 0;
  moods = ["gone", "gone", "gone"];
  const [status, got] = await probe();
  assert.deepEqual([status, got.code, visits], [502, "connect", 3]);
});

test("a bad moment of Microsoft's sign-in is not the end of it", async () => {
  tokenTrouble = [503, 429];
  assert.equal((await probe())[0], 200);
  tokenTrouble = [503, 503, 503];
  assert.deepEqual([(await probe())].map(([s, b]) => [s, b.code]), [[502, "connect"]]);
  tokenTrouble = [400];
  assert.deepEqual([(await probe())].map(([s, b]) => [s, b.code]), [[401, "auth"]]);
});

test("a mailbox that cannot send can still be read", async () => {
  sends = false;
  const [status, got] = await probe();
  assert.equal(status, 200);
  assert.equal(got.folders?.length, 1);
  assert.match(got.mute!, /SmtpClientAuthentication is disabled/);
});
