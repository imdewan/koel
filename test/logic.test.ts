import assert from "node:assert/strict";
import { test } from "node:test";
import { machineAddress } from "../shared/classify.ts";
import { escapeHtml, markdownToHtml } from "../shared/markdown.ts";
import { makeSnippet } from "../server/mail/text.ts";
import { parseQuery } from "../shared/query.ts";
import { emptyVault, type Vault } from "../shared/types.ts";
import { CLAIM_LIFE, mergeVaults, normaliseVault } from "../shared/vault.ts";
import { parseWhen, presets } from "../src/lib/when.ts";

/* Two devices, one vault */

const T = 1_800_000_000_000;
const vault = (change: (v: Vault) => void): Vault => {
  const v = emptyVault();
  change(v);
  return v;
};
const snippet = (id: string, body: string, t: number) => ({ id, name: id, body, t }) as Vault["snippets"][number];

test("changes made on two devices are both kept, in either order", () => {
  const a = vault((v) => v.snippets.push(snippet("one", "new", T + 2), snippet("two", "old", T)));
  const b = vault((v) => v.snippets.push(snippet("one", "old", T), snippet("two", "new", T + 1), snippet("three", "added", T)));
  for (const v of [mergeVaults(a, b, T), mergeVaults(b, a, T)]) {
    assert.deepEqual(Object.fromEntries(v.snippets.map((s) => [s.id, s.body])), { one: "new", two: "new", three: "added" });
  }
});

test("something removed stays removed, unless it was changed afterwards", () => {
  const has = (t: number) => vault((v) => v.snippets.push(snippet("x", "here", t)));
  const removed = vault((v) => (v.gone.x = T + 5));
  assert.equal(mergeVaults(has(T), removed, T + 10).snippets.length, 0);
  assert.equal(mergeVaults(removed, has(T), T + 10).snippets.length, 0);
  assert.equal(mergeVaults(has(T + 6), removed, T + 10).snippets.length, 1);
  assert.deepEqual(mergeVaults(removed, emptyVault(), T + 200 * 86_400_000).gone, {});
});

test("only one device sends a scheduled mail: the saved claim wins, even against a faster clock", () => {
  const s = (claimedBy: string | undefined, t: number) => vault((v) => v.scheduled.push({ id: "s", t, claimedBy } as Vault["scheduled"][number]));
  assert.equal(mergeVaults(s("mine", T + 999), s("theirs", T), T).scheduled[0].claimedBy, "theirs");
  assert.equal(mergeVaults(s("mine", T + 1), s(undefined, T), T).scheduled[0].claimedBy, "mine");
});

test("a claim left behind by a closed device gives way, a fresh one does not", () => {
  const s = (claimedBy: string, claimedAt: number) => vault((v) => v.scheduled.push({ id: "s", t: claimedAt, claimedBy, claimedAt } as Vault["scheduled"][number]));
  assert.equal(mergeVaults(s("mine", T + CLAIM_LIFE + 1), s("closed", T), T).scheduled[0].claimedBy, "mine");
  assert.equal(mergeVaults(s("mine", T + CLAIM_LIFE - 1), s("theirs", T), T).scheduled[0].claimedBy, "theirs");
  // Two devices taking over together: the one saved first keeps it.
  assert.equal(mergeVaults(s("mine", T + CLAIM_LIFE + 900), s("other", T + CLAIM_LIFE + 100), T).scheduled[0].claimedBy, "other");
});

test("a vault from an older version gets the new settings, and AI help still asks first", () => {
  const old = JSON.parse(JSON.stringify(emptyVault())) as Vault;
  delete (old.settings as Partial<Vault["settings"]>).ai;
  old.settings.density = "compact";
  const v = normaliseVault(old);
  assert.equal(v.settings.ai, "ask");
  assert.equal(v.settings.density, "compact");
});

/* Times in words */

const now = new Date(2027, 0, 1, 10, 30); // A Friday.
const on = (text: string) => {
  const d = parseWhen(text, now);
  return d && `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};
test("times people type", () => {
  const cases: [string, string | null][] = [
    ["tomorrow 8am", "2027-1-2 8:00"], ["tmrw", "2027-1-2 8:00"], ["fri", "2027-1-8 8:00"], ["friday 3pm", "2027-1-1 15:00"], ["next monday at 9", "2027-1-4 9:00"], ["in 2 hours", "2027-1-1 12:30"], ["45 min", "2027-1-1 11:15"],
    ["in a week", "2027-1-8 8:00"], ["2 months", "2027-3-1 8:00"], ["9am", "2027-1-2 9:00"], ["at 5", "2027-1-1 17:00"], ["12am", "2027-1-2 0:00"], ["noon", "2027-1-1 12:00"], ["tonight", "2027-1-1 18:00"], ["today", "2027-1-1 13:00"],
    ["weekend", "2027-1-2 9:00"], ["next week", "2027-1-4 8:00"], ["next month", "2027-2-1 8:00"], ["15 jan 3pm", "2027-1-15 15:00"], ["March 3rd", "2027-3-3 8:00"], ["31 dec", "2027-12-31 8:00"], ["2027-02-10 14:15", "2027-2-10 14:15"],
    ["1 jan 2020", null], ["31 feb", null], ["blah", null], ["25:00", null], ["", null],
  ];
  assert.deepEqual(cases.map(([text]) => [text, on(text)]), cases);
});
test("a month from the 31st is the end of the next one", () => {
  assert.equal(parseWhen("in 1 month", new Date(2027, 0, 31, 9))?.toDateString(), new Date(2027, 1, 28).toDateString());
});
test("every suggested time is ahead of now, and they come in order", () => {
  for (let h = 0; h < 24 * 35; h += 5) {
    const at = new Date(2027, 0, 1, h, 59);
    const dates = presets(at).map((p) => p.date.getTime());
    assert.ok(dates.every((d) => d > at.getTime()), at.toString());
    assert.deepEqual(dates, [...dates].sort((a, b) => a - b), at.toString());
  }
});

/* Search words and light Markdown */

test("search words", () => {
  const q = parseQuery('from:sam -from:"big co" is:unread has:files after:2027-01-05 "exact words" http://x.y budget');
  assert.deepEqual([q.from, q.not, q.unread, q.attachment, q.words], [["sam"], ["from:big co"], true, true, ["exact words", "http://x.y", "budget"]]);
  assert.equal(q.after, new Date(2027, 0, 5).getTime());
});
test("text from agents and snippets cannot carry code", () => {
  assert.equal(escapeHtml(`<a href="x" onclick='y'>&`), "&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;");
  const html = markdownToHtml('<img src=x onerror=alert(1)> [go](javascript:alert(1)) [ok](https://a.b/"onmouseover="x) **bold**\n\n- one\n- <b>two</b>');
  assert.ok(!/<img|<b>two|href="javascript|"onmouseover="/.test(html), html);
  assert.match(html, /<b>bold<\/b>/);
  assert.match(html, /<ul><li>one<\/li>/);
});

test("addresses nobody writes to are not suggested, people's are", () => {
  for (const a of ["1axdpe765855-maya=example.com@bounce.shop.com", "no-reply@shop.com", "bounces+123@list.org", "account.noreply@shop.com", "mailer-daemon@example.com", `${"x".repeat(41)}@shop.com`]) assert.equal(machineAddress(a), true, a);
  for (const a of ["maya.okafor@example.com", "theo+work@example.com", "support@koel.email", "reply.all.fan@example.com"]) assert.equal(machineAddress(a), false, a);
});

test("the preview line never shows code or a sender's stand-in text", () => {
  const page = "<html> <head></head> <body> <p>Dear Member,</p> <p>Your statement for October is ready.</p></body></html>";
  assert.equal(makeSnippet(page, false), "Dear Member, Your statement for October is ready.", "a page sent as plain text");
  assert.equal(makeSnippet(page, true), "Dear Member, Your statement for October is ready.");
  assert.equal(makeSnippet("Your email client does not support HTML.", false), "");
  assert.equal(makeSnippet("Use <b> for bold, and a < b holds.", false), "Use <b> for bold, and a < b holds.", "talk about code stays as it was written");
});
