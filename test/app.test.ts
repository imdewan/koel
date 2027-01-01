import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { test } from "node:test";
import { noteId } from "../shared/automations.ts";
import { providerById, settingsFor } from "../shared/providers.ts";
import { emptyVault } from "../shared/types.ts";
import { kindOf } from "../src/lib/files.ts";
import { type Msg, refreshRules, type Thread } from "../src/lib/mailbox.ts";
import { tagsOf } from "../src/lib/noted.ts";
import { readTable, shown, unzip } from "../src/lib/office.ts";
import { compile, remoteTerms } from "../src/lib/search.ts";
import { session } from "../src/lib/session.ts";
import { alone, myName } from "../src/lib/ui.ts";

/* Parts of the app that work without a browser */

const T = 1_800_000_000_000;
const ME = "me@work.local";
const v = emptyVault();
v.accounts.push({ id: "a", email: ME, name: "Me", profileId: "p1", auth: { type: "password", user: ME, pass: "" } } as never);
const mail = (n: number, change: object = {}): Msg => ({ id: `m${n}`, acc: "a", mid: `<${n}@x>`, tid: "t", from: { name: "Maya Okafor", email: "maya@work.local" }, to: [{ name: "", email: ME }], cc: [], subject: "Launch plan", snippet: "Lunch on Friday?", date: T + n, files: 0, ...change }) as never;
const thread = (msgs: Msg[], change: object = {}): Thread => ({ id: "t", acc: "a", msgs, last: msgs.at(-1), unread: true, starred: false, cat: "important", roles: new Set(["inbox"]), ...change }) as never;

test("a search with OR and with things left out", () => {
  session.set({ vault: v });
  const t = thread([mail(1)]);
  const yes = ["from:maya", "from:brad OR from:maya", "(from:brad OR lunch) is:unread", "-from:brad", "-category:promo", "-in:sent lunch", "-from:brad OR from:brad", "-(from:brad OR category:news)"];
  const no = ["from:brad", "from:brad OR category:promo", "-from:maya", "-category:important", "-is:unread", "-(from:brad OR from:maya)", "lunch -friday", "-tag:receipts is:read"];
  for (const q of yes) assert.equal(compile(q)(t), true, q);
  for (const q of no) assert.equal(compile(q)(t), false, q);
  assert.deepEqual(remoteTerms("from:a OR (from:b budget)").map((x) => [x.from, x.text]), [["a", undefined], ["b", "budget"]]);
  assert.equal(remoteTerms("a OR b OR c OR d OR e OR f").length, 4);
});

test("a tag that waits for an answer goes when the answer is there", () => {
  const first = mail(1);
  session.set({ vault: { ...v, tags: [{ id: "r", name: "Needs reply", reply: true, order: 0, t: T }, { id: "b", name: "Bills", order: 1, t: T }], noted: [{ id: noteId("a", first.mid), t: T, g: ["r", "b"] }] } });
  refreshRules();
  const names = (t: Thread) => tagsOf(t).map((x) => x.name);
  assert.deepEqual(names(thread([first])), ["Needs reply", "Bills"]);
  assert.deepEqual(names(thread([first, mail(2, { from: { name: "Me", email: ME }, own: true })])), ["Bills"]);
  // A draft is no answer yet.
  assert.deepEqual(names(thread([first, mail(2, { from: { name: "Me", email: ME }, own: true, draft: true })])), ["Needs reply", "Bills"]);
  assert.equal(compile("tag:needs-reply")(thread([first])), true);
  assert.equal(compile('tag:"needs reply"')(thread([first])), true);
});

test("with one profile, Koel goes by account", () => {
  const one = emptyVault();
  assert.equal(alone({ ...one, profiles: [{ id: "1" }] } as never), true);
  assert.equal(alone({ ...one, profiles: [{ id: "1" }, { id: "2" }] } as never), false);
});

test("the sidebar knows your name", () => {
  const list = (...names: [string, string][]) => ({ ...emptyVault(), accounts: names.map(([email, name], order) => ({ email, name, order })) }) as never;
  assert.equal(myName(list(["a@x.test", "Sam Ellis"], ["Me@x.test", "Alex Ellis"]), "me@x.test"), "Alex Ellis");
  assert.equal(myName(list(["me@x.test", ""], ["b@x.test", "b@x.test"], ["c@x.test", "Sam Ellis"]), "me@x.test"), "Sam Ellis");
  assert.equal(myName(list(), "me@x.test"), "me");
  const own = emptyVault();
  own.settings.name = " Al ";
  assert.equal(myName(own, "me@x.test"), "Al");
});

test("a work address at Microsoft uses the servers for work", () => {
  const p = providerById("outlook")!;
  assert.equal(settingsFor(p, "outlook.com").smtp!.host, "smtp-mail.outlook.com");
  assert.equal(settingsFor(p, "northwind.studio").smtp!.host, "smtp.office365.com");
});

/* Previews */

/** One zip with one file in it, by hand. */
function zip(name: string, data: Buffer, method = 8): ArrayBuffer {
  const n = Buffer.from(name), body = method ? deflateRawSync(data) : data;
  const local = Buffer.alloc(30), list = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8); local.writeUInt32LE(body.length, 18); local.writeUInt16LE(n.length, 26);
  list.writeUInt32LE(0x02014b50, 0); list.writeUInt16LE(method, 10); list.writeUInt32LE(body.length, 20); list.writeUInt16LE(n.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 10); end.writeUInt32LE(30 + n.length + body.length, 16);
  return new Uint8Array(Buffer.concat([local, n, body, list, n, end])).buffer;
}

test("zipped documents are read, and a bomb is not", async () => {
  for (const method of [0, 8]) assert.equal(await (await unzip(zip("a/b.xml", Buffer.from("<x>ö</x>"), method))).text("a/b.xml"), "<x>ö</x>");
  assert.equal(await (await unzip(zip("a", Buffer.from("x")))).text("b"), null);
  await assert.rejects(unzip(new TextEncoder().encode("this is not a zip at all, really").buffer as ArrayBuffer), /damaged/);
  const bomb = await unzip(zip("big", Buffer.alloc(80 * 1024 * 1024)));
  await assert.rejects(bomb.bytes("big"), /too large/);
});

test("numbers look the way the sheet says", () => {
  const was = [shown(0.256, "0.0%"), shown(-1234.5, '"$"#,##0.00'), shown(5, "000"), shown(1.1 + 2.2, "General")];
  assert.deepEqual([was[0], was[1], was[3]], ["25.6%", "-$1,234.50", "3.3"]);
  assert.match(shown(46023, "yyyy-mm-dd"), /2026/);
  assert.match(shown(46023.5, "h:mm"), /12/);
});

test("tables of text, however they are separated", () => {
  assert.deepEqual(readTable('\ufeffname;note\r\n"Sam; Ellis";"said ""hi""\nand left"\r\n').rows, [["name", "note"], ["Sam; Ellis", 'said "hi"\nand left']]);
  assert.deepEqual(readTable("a\tb\n1\t2").rows, [["a", "b"], ["1", "2"]]);
  const long = readTable(Array(5000).fill("x,y").join("\n"));
  assert.equal(long.rows.length, 1000);
  assert.equal(long.cut, true);
});

test("the name decides how a file is shown, and a page is never run", () => {
  const kind = (name: string, type = "application/octet-stream") => kindOf({ name, type });
  assert.deepEqual(["a.PDF", "b.docx", "c.xlsx", "d.pptx", "e.csv", "f.jpg", "g.mp3", "h.mov"].map((n) => kind(n)), ["pdf", "word", "sheet", "slides", "table", "image", "audio", "video"]);
  assert.equal(kind("setup.exe"), null);
  assert.ok(["text", null].includes(kind("page.html", "text/html")));
});
