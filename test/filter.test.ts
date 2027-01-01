import assert from "node:assert/strict";
import { test } from "node:test";
import { alternatives, filterQuery, parseQuery } from "../shared/query.ts";

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();

test("a filter says the same as the search it stands for", () => {
  assert.equal(filterQuery({}), "");
  assert.equal(filterQuery({ sender: "  ", words: " ", accounts: [], tags: [] }), "");
  const q = parseQuery(filterQuery({ read: "unread", starred: true, files: true, sender: 'Maya "M" Okafor', words: "launch plan", when: "7d" }));
  assert.deepEqual([q.unread, q.starred, q.attachment, q.from, q.words], [true, true, true, ["maya m okafor"], ["launch", "plan"]]);
  assert.ok(Math.abs(q.after! - (Date.now() - 7 * 86_400_000)) < 2000);
  assert.equal(parseQuery(filterQuery({ read: "read" })).unread, false);
  assert.ok(parseQuery(filterQuery({ when: "-1y" })).before! < Date.now() - 364 * 86_400_000);
});

test("both ends of a range belong to it", () => {
  const q = parseQuery(filterQuery({ after: "2026-02-27", before: "2026-02-28" }));
  assert.deepEqual([q.after, q.before], [day(2026, 2, 27), day(2026, 3, 1)]);
  assert.equal(parseQuery(filterQuery({ before: "2026-12-31" })).before, day(2027, 1, 1));
});

test("several accounts or tags mean any of them, and everything else still has to hold", () => {
  const ways = alternatives(filterQuery({ files: true, accounts: ["a@x.io", "b@x.io"], tags: ["Needs reply", "Travel"] })).map(parseQuery);
  assert.equal(ways.length, 4);
  assert.ok(ways.every((w) => w.attachment));
  assert.deepEqual(ways.map((w) => [w.account[0], w.tag[0]].join()).sort(), ["a@x.io,needs reply", "a@x.io,travel", "b@x.io,needs reply", "b@x.io,travel"]);
  const or = alternatives(filterQuery({ read: "unread", words: "invoice OR receipt" })).map(parseQuery);
  assert.deepEqual(or.map((w) => [w.unread, w.words[0]]), [[true, "invoice"], [true, "receipt"]]);
});
