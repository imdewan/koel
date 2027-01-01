import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeAll } from "../server/mail/pool.ts";
import { setAllowPrivate } from "../server/mail/guard.ts";
import { fetchBodies, fetchPart, listFolders, olderHeaders, performOps, searchMail, syncFolders } from "../server/mail/imap.ts";
import { saveDraft, sendMail, verifySmtp } from "../server/mail/smtp.ts";
import { access, deliver, raw, startSmtp, user } from "./support/world.ts";

let smtp: Awaited<ReturnType<typeof startSmtp>>;
before(async () => {
  setAllowPrivate(true);
  smtp = await startSmtp();
});
after(async () => {
  closeAll();
  await smtp.close();
});

const PLAIN = (id: string, subject: string, extra = "") => `From: Ada Lovelace <ada@example.com>
To: me@test.local
Subject: ${subject}
Message-ID: <${id}@example.com>
${extra}Content-Type: text/plain; charset=utf-8

Hello there, this is ${subject}.
`;

test("first sync, then new mail, flag changes and removals", async () => {
  const me = user("sync");
  const a = access(me);
  for (let i = 1; i <= 5; i++) await deliver(me, PLAIN(`m${i}`, `Message ${i}`));
  const [first] = await syncFolders(a, [{ path: "INBOX", limit: 3 }]);
  assert.deepEqual(first.added.map((h) => h.subject).sort(), ["Message 3", "Message 4", "Message 5"]);
  assert.equal(first.added[0].snippet.startsWith("Hello there, this is Message"), true);
  assert.equal(first.added[0].from.name, "Ada Lovelace");
  assert.equal(first.state.count, 5);

  const older = await olderHeaders(a, "INBOX", first.state.lo, 10);
  assert.deepEqual(older.headers.map((h) => h.subject).sort(), ["Message 1", "Message 2"]);
  assert.equal(older.done, true);

  const [quiet] = await syncFolders(a, [{ path: "INBOX", state: first.state, limit: 3 }]);
  assert.equal(quiet.added.length + quiet.flags.length, 0);
  assert.equal(quiet.present, undefined);

  const c = await raw(me);
  await c.mailboxOpen("INBOX");
  await c.messageFlagsAdd("5", ["\\Seen", "\\Flagged"]);
  await c.messageDelete("4");
  await c.logout();
  await deliver(me, PLAIN("m6", "Message 6", "References: <m5@example.com>\nIn-Reply-To: <m5@example.com>\n"));

  const [next] = await syncFolders(a, [{ path: "INBOX", state: quiet.state, limit: 3 }]);
  assert.deepEqual(next.added.map((h) => h.subject), ["Message 6"]);
  assert.deepEqual(next.added[0].refs, ["m5@example.com"]);
  assert.deepEqual(next.flags, [[5, 1, 1, 0]]);
  assert.deepEqual(next.present, [[3, 3], [5, 6]]);
});

test("bodies: encodings, charsets, inline images and attachments", async () => {
  const me = user("body");
  const a = access(me);
  await deliver(me, `From: =?utf-8?B?SsO8cmdlbg==?= <jurgen@example.com>
To: me@test.local
Subject: =?iso-8859-1?Q?Gr=FC=DFe?=
Message-ID: <enc@example.com>
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary=outer

--outer
Content-Type: multipart/alternative; boundary=inner

--inner
Content-Type: text/plain; charset=iso-8859-1
Content-Transfer-Encoding: quoted-printable

Gr=FC=DFe aus K=F6ln, soft=
 wrapped
--inner
Content-Type: multipart/related; boundary=rel

--rel
Content-Type: text/html; charset=windows-1252
Content-Transfer-Encoding: base64

PHA+R3L832UgPGltZyBzcmM9ImNpZDpsb2dvIj4gkzwvcD4=
--rel
Content-Type: image/png; name=logo.png
Content-ID: <logo>
Content-Disposition: inline; filename=logo.png
Content-Transfer-Encoding: base64

iVBORw0KGgo=
--rel--
--inner--
--outer
Content-Type: application/pdf; name="Q3 report.pdf"
Content-Disposition: attachment; filename="Q3 report.pdf"
Content-Transfer-Encoding: base64

JVBERi0xLjQKdGVzdA==
--outer--
`);
  const [s] = await syncFolders(a, [{ path: "INBOX", limit: 10 }]);
  assert.equal(s.added[0].from.name, "Jürgen");
  assert.equal(s.added[0].subject, "Grüße");
  assert.equal(s.added[0].snippet, "Grüße aus Köln, soft wrapped");
  assert.equal(s.added[0].files, 1);
  const [body] = await fetchBodies(a, "INBOX", [s.added[0].uid]);
  assert.equal(body.text?.trim(), "Grüße aus Köln, soft wrapped");
  assert.equal(body.html, '<p>Grüße <img src="cid:logo"> “</p>');
  assert.deepEqual(body.attachments.map((x) => [x.name, x.inline]), [["logo.png", true], ["Q3 report.pdf", false]]);
  const file = await fetchPart(a, "INBOX", s.added[0].uid, body.attachments[1].part);
  assert.equal(file.data.toString(), "%PDF-1.4\ntest");
});

test("categories come from headers", async () => {
  const me = user("cat");
  await deliver(me, PLAIN("p", "Lunch?"));
  await deliver(me, PLAIN("n", "This week in type", "List-Unsubscribe: <https://example.com/u/1>, <mailto:leave@example.com>\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\nList-Id: <type.example.com>\n"));
  await deliver(me, PLAIN("o", "Your build passed").replace("Ada Lovelace <ada@", "CI <notifications@"));
  await deliver(me, PLAIN("c", "Your verification code is 123456").replace("Ada Lovelace <ada@", "Bank <noreply@"));
  const [s] = await syncFolders(access(me), [{ path: "INBOX", limit: 10 }]);
  const cats = Object.fromEntries(s.added.map((h) => [h.mid.split("@")[0], h.cat]));
  assert.deepEqual(cats, { p: "important", n: "news", o: "other", c: "important" });
  assert.deepEqual(s.added.find((h) => h.cat === "news")?.unsub, { http: "https://example.com/u/1", mail: "leave@example.com", oneClick: true });
});

test("archive, flag, search and undo", async () => {
  const me = user("ops");
  const a = access(me);
  await deliver(me, PLAIN("x", "Zebra crossing"));
  const [s] = await syncFolders(a, [{ path: "INBOX", limit: 10 }]);
  const uid = s.added[0].uid;
  const [star, move] = await performOps(a, [
    { op: "flag", path: "INBOX", uids: [uid], add: ["\\Flagged"] },
    { op: "move", path: "INBOX", uids: [uid], to: "archive" },
  ]);
  assert.equal(star.ok && move.ok, true);
  assert.equal(move.uidMap?.length, 1);
  const folders = await listFolders(a);
  assert.equal(folders.find((f) => f.role === "archive")?.path, move.to);
  const found = await searchMail(a, { text: "zebra" }, [], 20);
  assert.equal(found.flatMap((f) => f.headers)[0].starred, true);
  const [back] = await performOps(a, [{ op: "move", path: move.to!, uids: [move.uidMap![0][1]], to: "inbox" }]);
  assert.equal(back.to, "INBOX");
});

test("send files one copy in Sent, delivers, and hides Bcc from recipients", async () => {
  const from = user("from");
  const to = user("to");
  const hidden = user("hidden");
  const a = access(from, smtp.port);
  await verifySmtp(a);
  const res = await sendMail(a, {
    from: { name: "Sender", email: from }, to: [{ name: "", email: to }], cc: [], bcc: [{ name: "", email: hidden }],
    subject: "Hi\r\nX-Injected: yes", html: "<p>Hello <b>you</b></p>", text: "Hello you",
    attachments: [{ name: "a.txt", type: "text/plain", size: 2, data: Buffer.from("ok").toString("base64") }],
  }, true);
  assert.equal(res.filed, true);
  const [inbox] = await syncFolders(access(to), [{ path: "INBOX", limit: 5 }]);
  assert.equal(inbox.added[0].mid, res.messageId);
  assert.equal(inbox.added[0].files, 1);
  const last = smtp.sent.at(-1)!;
  assert.equal(/^X-Injected/im.test(last.raw), false);
  assert.equal(last.raw.includes(hidden), false);
  assert.equal(last.to.includes(hidden), true);
  const sent = (await listFolders(a)).find((f) => f.role === "sent")!;
  const [copy] = await syncFolders(a, [{ path: sent.path, limit: 5 }]);
  assert.equal(copy.added.length, 1);
  const draft = await saveDraft(a, { from: { name: "", email: from }, to: [], cc: [], bcc: [], subject: "Later", html: "", text: "wip", attachments: [] });
  assert.equal(typeof draft.uid, "number");
});

test("a wrong password says so, and never borrows a good connection", async () => {
  const me = user("auth");
  const good = access(me);
  await listFolders(good);
  await assert.rejects(listFolders({ ...good, auth: { type: "password", user: me, pass: "nope" } }), (e: { code: string }) => e.code === "auth");
});

test("mail without a date gets the one written on it, or the one of the mail next to it", async () => {
  const me = user("undated");
  const bare = (id: string, extra = "") => `From: Ada <ada@example.com>\nTo: me@test.local\nSubject: ${id}\nMessage-ID: <${id}@example.com>\n${extra}\nHello.\n`;
  const day = new Date("2026-11-20T09:00:00Z");
  await deliver(me, PLAIN("dated", "Dated"), "INBOX", [], day);
  await deliver(me, bare("lost"), "INBOX", [], new Date(0));
  await deliver(me, bare("passed", "Received: from a.example by b.example with ESMTP id 1;\n Sat, 21 Nov 2026 10:00:00 +0000 (UTC)\n"), "INBOX", [], new Date(0));
  const [{ added }] = await syncFolders(access(me), [{ path: "INBOX", limit: 10 }]);
  const at = Object.fromEntries(added.map((h) => [h.subject, new Date(h.date).toISOString().slice(0, 16)]));
  assert.deepEqual(at, { Dated: "2026-11-20T09:00", lost: "2026-11-20T09:00", passed: "2026-11-21T10:00" });
});
