import assert from "node:assert/strict";
import { before, test } from "node:test";
import { sealBytes, setArgon } from "../shared/crypto.ts";
import { type Account, emptyVault, type Header } from "../shared/types.ts";
import { disk, install } from "./support/disk.ts";

install();
const S = await import("../src/lib/session.ts");
// Without a browser there is no worker for the slow password step. What is tested here is the mail.
setArgon(async () => new Uint8Array(32).fill(7));
type Mailbox = typeof import("../src/lib/mailbox.ts");
/** Each of these is a window of its own: same login, same disk, a memory of its own. */
const another = (name: string): Promise<Mailbox> => import(`../src/lib/mailbox.ts?${name}`) as Promise<Mailbox>;

const account = (id: string): Account => ({
  id, profileId: "p", email: `me@${id}.test`, name: "Me", provider: "other", order: 0, t: 1,
  imap: { host: "x", port: 993, security: "tls" }, smtp: { host: "x", port: 465, security: "tls" }, auth: { type: "password", user: `me@${id}.test`, pass: "x" },
} as Account);

// Koel forgets the password some minutes after it was typed. The test does not wait for that.
const wait = globalThis.setTimeout;
globalThis.setTimeout = ((fn: () => void, ms?: number) => { const t = wait(fn, ms); if ((ms ?? 0) > 60_000) t.unref(); return t; }) as typeof setTimeout;

before(async () => {
  const v = emptyVault();
  for (const id of ["many", "old", "busy", "two", "mix", "gone"]) v.accounts.push(account(id));
  await S.create({ email: "me@many.test", password: "long enough for a test", vault: v, synced: false });
});

const mail = (n: number, more: Partial<Header> = {}): Header => ({
  uid: n, mid: `n${n}@mail.test`, refs: [], from: { name: `Person ${n % 90}`, email: `p${n % 90}@mail.test` }, to: [{ name: "Me", email: "me@many.test" }], cc: [],
  subject: `Mail ${n}`, date: 1.7e12 + n * 60_000, seen: false, starred: false, answered: false, draft: false, snippet: `Text ${n}`, files: 0, cat: "important", size: 1000, ...more,
});
const range = (from: number, to: number, more?: (n: number) => Partial<Header>): Header[] => Array.from({ length: to - from + 1 }, (_, i) => mail(from + i, more?.(from + i)));
const boxes = (acc: string): string[] => [...disk("index").keys()].filter((k) => k.startsWith(`m:${acc}:`));
const ids = (M: Mailbox, acc: string): string[] => [...M.messagesIn(acc, "INBOX")].map((m) => m.mid).sort();
/** Which messages stand together, whatever the conversation is called. */
const together = (M: Mailbox, acc: string): string[] => [...M.allThreads()].filter((t) => t.acc === acc).map((t) => t.msgs.map((m) => m.uid || m.at.INBOX).sort((a, b) => a - b).join()).sort();
const shuffle = <T>(list: T[], seed: number): T[] => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { seed = (seed * 1103515245 + 12345) % 2147483648; const j = seed % (i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
};

test("a mailbox that grows is spread over more boxes, and one change rewrites only one of them", async () => {
  const M = await another("many");
  await M.load();
  for (let n = 1; n <= 6000; n += 250) M.upsert("many", "INBOX", range(n, n + 249));
  await M.persist();
  assert.equal(boxes("many").length, 96);
  const was = new Map(disk("index"));
  M.setFlags(["many|n17@mail.test"], { starred: true });
  await M.persist();
  assert.deepEqual([...disk("index")].filter(([k, v]) => was.get(k) !== v).map(([k]) => k.split(":")[0]).sort(), ["a", "m"]);

  const again = await another("many2");
  await again.load();
  assert.equal(ids(again, "many").length, 6000);
  assert.equal(again.message("many|n17@mail.test")?.starred, true);
  assert.equal(again.message("many|n17@mail.test")?.snippet, "Text 17");
  again.remove(again.message("many|n18@mail.test")!);
  await again.persist();
  const third = await another("many3");
  await third.load();
  assert.equal(ids(third, "many").length, 5999);
});

test("mail saved by an earlier Koel is all there, and is put in the new order once", async () => {
  const rows = range(1, 5200).map(({ ...h }) => ({ ...h, at: { INBOX: h.uid } }));
  const box = (mid: string) => { let h = 0; for (let i = 0; i < mid.length; i++) h = (h * 31 + mid.charCodeAt(i)) | 0; return Math.abs(h) % 24; };
  for (let b = 0; b < 24; b++) disk("index").set(`m:old:${b}`, await sealBytes(S.cacheKey(), rows.filter((r) => box(r.mid) === b)));
  const M = await another("old");
  await M.load();
  assert.equal(ids(M, "old").length, 5200);
  await M.persist();
  assert.equal(boxes("old").length, 96);
  const again = await another("old2");
  await again.load();
  assert.deepEqual(ids(again, "old"), ids(M, "old"));
  const now = new Map(disk("index"));
  await again.persist();
  assert.deepEqual([...disk("index")].filter(([k, v]) => now.get(k) !== v), []);
});

test("mail that comes in while the rest is being written is not lost", async () => {
  const M = await another("busy");
  await M.load();
  M.upsert("busy", "INBOX", range(1, 3000));
  const first = M.persist();
  for (let n = 3001; n <= 5400; n += 100) {
    M.upsert("busy", "INBOX", range(n, n + 99));
    await new Promise((r) => setImmediate(r));
  }
  await Promise.all([first, M.persist(), M.persist()]);
  const again = await another("busy2");
  await again.load();
  assert.equal(ids(again, "busy").length, 5400);
});

test("two open windows that spread the same mail differently keep every message once", async () => {
  const a = await another("two-a");
  await a.load();
  a.upsert("two", "INBOX", range(1, 4000));
  await a.persist();
  const b = await another("two-b");
  await b.load();
  // The first one grows past the limit. The second still has the smaller spread, and changes something.
  a.upsert("two", "INBOX", range(4001, 5000));
  await a.persist();
  b.setFlags(["two|n5@mail.test", "two|n6@mail.test"], { seen: true });
  await b.persist();
  const c = await another("two-c");
  await c.load();
  const all = ids(c, "two");
  assert.equal(all.length, new Set(all).size);
  for (let n = 1; n <= 4000; n++) assert.ok(c.message(`two|n${n}@mail.test`), `message ${n}`);
  assert.equal([...c.allThreads()].filter((t) => t.acc === "two").reduce((n, t) => n + t.msgs.length, 0), all.length);
  await c.persist();
  const d = await another("two-d");
  await d.load();
  assert.deepEqual(ids(d, "two"), all);
});

test("conversations come out the same in whatever order their mail arrives", async () => {
  // Every other conversation names only the mail before it, as Outlook does, the rest name all of them.
  const list = range(1, 900, (n) => {
    const root = n - ((n - 1) % 9);
    return { refs: n === root ? [] : root % 2 ? [`n${n - 1}@mail.test`] : Array.from({ length: n - root }, (_, i) => `n${root + i}@mail.test`) };
  });
  const expected = Array.from({ length: 100 }, (_, i) => range(i * 9 + 1, i * 9 + 9).map((h) => h.uid).join()).sort();
  for (const seed of [1, 2, 3]) {
    const M = await another(`mix${seed}`);
    await M.load();
    const mixed = shuffle(list, seed);
    for (let i = 0; i < mixed.length; i += 50) {
      M.upsert("mix", "INBOX", mixed.slice(i, i + 50));
      // Conversations are also looked at in between, as the list does.
      if (i % 200 === 0) [...M.allThreads()];
    }
    const at = new Map([...M.messagesIn("mix", "INBOX")].map((m) => [m.at.INBOX, m]));
    assert.deepEqual([...M.allThreads()].filter((t) => t.acc === "mix").map((t) => t.msgs.map((m) => m.at.INBOX).join()).sort(), expected);
    // Nothing is left behind under a name a conversation had before, and the old name still finds it.
    for (const m of at.values()) assert.ok(M.thread(m.tid)?.msgs.includes(m));
    if (seed === 3) {
      await M.persist();
      const again = await another("mix-again");
      await again.load();
      assert.deepEqual(together(again, "mix"), together(M, "mix"));
      // An open conversation or a half-written reply still knows the name from before the reload.
      for (const t of M.allThreads()) if (t.acc === "mix") assert.deepEqual(again.thread(t.id)?.msgs.map((m) => m.id), t.msgs.map((m) => m.id));
    }
  }
});

test("an answer makes what somebody sent before important", async () => {
  const M = await another("known");
  await M.load();
  const shop = { name: "Nadia", email: "nadia@tools.test" };
  M.upsert("gone", "INBOX", [mail(1, { from: shop, cat: "other", unsub: { http: "https://x.test", oneClick: false } })]);
  const before = M.thread("gone|n1@mail.test")!.cat;
  assert.notEqual(before, "important");
  M.upsert("gone", "Sent", [mail(2, { from: { name: "Me", email: "me@gone.test" }, to: [shop] })]);
  assert.equal(M.thread("gone|n1@mail.test")!.cat, "important");
});

test("letting go of everything while it is still being read leaves nothing behind", async () => {
  const first = await another("gone");
  await first.load();
  first.upsert("gone", "INBOX", range(1, 9000));
  await first.persist();
  const M = await another("gone2");
  const reading = M.load();
  await new Promise((r) => setTimeout(r, 3));
  M.reset();
  await reading;
  assert.equal(M.messageCount(), 0);
  assert.equal(M.mailbox.get().ready, false);
  await M.load();
  assert.equal(ids(M, "gone").length, 9000);
});
