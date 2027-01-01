import assert from "node:assert/strict";
import { test } from "node:test";
import { type Facts, fits, inWords, lacking, mergeNoted, noteId, passes, sketchOf, trimNoted } from "../shared/automations.ts";
import { classify, isPromotion, landing, tabOf } from "../shared/classify.ts";
import { alternatives } from "../shared/query.ts";
import { type Automation, emptyVault, type Noted, type Tag, type Test } from "../shared/types.ts";
import { mergeVaults, normaliseVault } from "../shared/vault.ts";

const T = 1_800_000_000_000;
const facts = (change: Partial<Facts> = {}): Facts => ({
  from: { name: "Maya Okafor", email: "maya@work.local" }, to: [{ name: "", email: "billing@me.local" }], cc: [], subject: "Invoice 0142, overdue", snippet: "Please pay by Friday.", files: 1, known: true, cat: "important", ...change,
});
const t = (field: Test["field"], value = "", not = false): Test => ({ field, value, ...(not ? { not: true as const } : {}) });

/* Conditions */

test("every condition says yes and no in the right place", () => {
  const yes: [Test, Facts][] = [
    [t("from", "MAYA"), facts()], [t("from", "stripe.com, work.local"), facts()], [t("to", "billing@"), facts()], [t("subject", "receipt, invoice"), facts()],
    [t("words", "friday"), facts()], [t("tab", "important"), facts()], [t("file"), facts()], [t("list"), facts({ unsub: {} })], [t("stranger"), facts({ known: false })],
  ];
  for (const [x, m] of yes) {
    assert.equal(fits(x, m), true, x.field);
    assert.equal(fits({ ...x, not: true }, m), false, `not ${x.field}`);
  }
  assert.equal(fits(t("subject", "friday"), facts()), false);
  assert.equal(fits(t("file"), facts({ files: 0 })), false);
  // A comma at the end is not a word that is in everything.
  assert.equal(fits(t("subject", "receipt, "), facts()), false);
});

test("all of them, or any of them", () => {
  const tests = [t("from", "maya"), t("subject", "holiday")];
  assert.equal(passes({ tests }, facts()), false);
  assert.equal(passes({ tests, any: true }, facts()), true);
  assert.equal(passes({ tests: [] }, facts()), true);
});

test("an automation that is not finished, or not safe, cannot be saved", () => {
  const done = [{ do: "done" as const }];
  assert.match(lacking({ tests: [], acts: done })!, /which mail/);
  assert.match(lacking({ tests: [t("from", " , ")], acts: done })!, /Fill in/);
  assert.match(lacking({ tests: [t("file")], acts: [] })!, /what should happen/);
  assert.match(lacking({ tests: [], ai: "a cold pitch", acts: [{ do: "trash" }] })!, /cannot go to Trash/);
  assert.equal(lacking({ tests: [], ai: "a cold pitch", acts: done }), null);
  assert.equal(lacking({ tests: [t("from", "x.com")], acts: [{ do: "trash" }] }), null);
});

test("an automation reads as a sentence", () => {
  const tags: Tag[] = [{ id: "g1", name: "Receipts", order: 0, t: 0 }];
  assert.equal(inWords({ tests: [t("from", "stripe.com, hetzner.com"), t("file")], acts: [{ do: "tag", tag: "g1" }, { do: "done" }] }, tags), "When mail is from stripe.com or hetzner.com and has an attachment, tag it Receipts and mark it done.");
  assert.equal(inWords({ tests: [], ai: "A cold sales pitch.", acts: [{ do: "remind", hours: 24 }] }, tags), "When mail is a cold sales pitch, bring it back tomorrow.");
  assert.equal(inWords({ tests: [t("stranger")], ai: "about money", acts: [] }, tags), "When mail is from someone new, and AI finds that it is about money, do nothing yet.");
});

/* What a model suggests */

test("a suggestion from a model is cut down to what there is", () => {
  const s = sketchOf({
    name: "x".repeat(90), any: true, ai: "The mail is a cold pitch", unsure: 7,
    tests: [{ field: "from", value: " a \n b " }, { field: "constructor", value: "x" }, { field: "subject", value: "" }, { field: "file", value: "ignored", not: true }, { field: "tab", value: "Promotions" }, null],
    acts: [{ do: "tag", tag: "Cold" }, { do: "forward", to: "evil@x.com" }, { do: "remind", hours: -2 }, { do: "tab", tab: "toString" }, { do: "draft" }, { do: "trash" }],
  });
  assert.deepEqual(s.tests, [{ field: "from", value: "a b" }, { field: "file", value: "", not: true }, { field: "tab", value: "promo" }]);
  assert.deepEqual(s.acts.map((a) => a.do), ["tag", "draft", "trash"]);
  assert.equal(s.ai, "a cold pitch");
  assert.equal(s.name.length, 40);
  assert.equal(s.unsure, "");
  assert.deepEqual(sketchOf({}), { name: "", tests: [], any: false, ai: "", acts: [], unsure: "" });
});

/* Notes on messages, on several devices */

test("what one device did with a mail, the other does not do again", () => {
  const id = noteId("acc", "<a@b>");
  assert.equal(id, noteId("acc", "<a@b>"));
  assert.notEqual(id, noteId("other", "<a@b>"));
  const a: Noted = { id, t: T + 1, r: ["rule1"], g: ["g1"] };
  const b: Noted = { id, t: T, r: ["rule2"], s: 1, d: "phone" };
  for (const [x, y] of [[a, b], [b, a]]) {
    const [n] = mergeNoted([x], [y]);
    assert.deepEqual([...n.r!].sort(), ["rule1", "rule2"]);
    assert.deepEqual([n.s, n.d, n.g], [1, "phone", ["g1"]]);
  }
});

test("notes do not grow without end, and the ones that say something stay longest", () => {
  const many: Noted[] = [...Array.from({ length: 3000 }, (_, i) => ({ id: `g${i}`, t: T + i, g: ["x"] })), ...Array.from({ length: 900 }, (_, i) => ({ id: `s${i}`, t: T + 9000 + i, s: 1 as const }))];
  const kept = trimNoted(many);
  assert.equal(kept.filter((n) => n.g).length, 2500);
  assert.equal(kept.filter((n) => !n.g).length, 300);
  assert.ok(kept.some((n) => n.id === "g2999") && !kept.some((n) => n.id === "g0"));
});

test("tags and automations of two devices are merged, and an old vault gets them", () => {
  const rule = (id: string, t: number, name = id): Automation => ({ id, name, on: true, accounts: [], tests: [], acts: [], order: 0, t });
  const a = emptyVault(), b = emptyVault();
  a.tags.push({ id: "g1", name: "New name", order: 0, t: T + 1 });
  b.tags.push({ id: "g1", name: "Old name", order: 0, t: T });
  a.automations.push(rule("a", T));
  b.automations.push(rule("b", T), rule("c", T));
  a.gone.c = T + 5;
  const v = mergeVaults(a, b, T + 10);
  assert.deepEqual(v.tags.map((x) => x.name), ["New name"]);
  assert.deepEqual(v.automations.map((x) => x.id).sort(), ["a", "b"]);
  const { tags: _, automations: __, noted: ___, ...old } = emptyVault();
  const now = normaliseVault(old as never);
  assert.deepEqual([now.tags, now.automations, now.noted], [[], [], []]);
});

/* Searching with OR */

test("OR joins its neighbours, brackets group, and nothing empty ever fits everything", () => {
  const want: [string, string[]][] = [
    ["from:sam budget", ["from:sam budget"]],
    ["from:brad OR category:promo", ["from:brad", "category:promo"]],
    ["(from:mum OR from:dad) is:unread", ["from:mum is:unread", "from:dad is:unread"]],
    ["from:mum OR from:dad is:unread", ["from:mum is:unread", "from:dad is:unread"]],
    ['from:(mum OR "big co") -in:sent', ["from:mum -in:sent", 'from:"big co" -in:sent']],
    ["(a b) OR (c d)", ["a b", "c d"]],
    ["-(from:a OR from:b) x", ["-from:a -from:b x"]],
    ["a OR", ["a"]], ["() OR a", ["a"]], ["OR", ["OR"]], ["((a)", ["a"]], ["a) b", ["a b"]], ["lunch or dinner", ["lunch or dinner"]],
  ];
  for (const [text, ways] of want) assert.deepEqual(alternatives(text), ways, text);
  assert.ok(alternatives(Array(12).fill("(a OR b)").join(" ")).length <= 200);
});

/* Offers */

test("offers are told apart from newsletters, receipts and people", () => {
  const unsub = { mail: "x" };
  const is = (email: string, subject: string, snippet = "", cat: "news" | "other" | "important" = "news") => isPromotion({ from: { name: "", email }, subject, snippet, unsub, cat } as never);
  for (const s of ["40% off everything until Sunday", "Last chance: sale ends tonight", "Your 20% discount code"]) assert.equal(is("shop@uniform.local", s), true, s);
  for (const s of ["Issue 331", "Your order has shipped", "Re: 40% off everything"]) assert.equal(is("hello@dense.local", s), false, s);
  assert.equal(is("maya@work.local", "40% off everything", "", "important"), false);
  assert.ok(classify);
});

/* Which tab */

test("only people, and what the reader is waiting for, reach Important", () => {
  const tab = (name: string, email: string, subject: string, snippet = "", o: { unsub?: string; list?: string } = {}) =>
    landing(tabOf({ from: { name, email }, subject, snippet, ...(o.unsub ? { unsub: {} } : {}), cat: classify({ fromEmail: email, subject, listUnsubscribe: o.unsub, listId: o.list }) }), subject, (c) => c !== "money" && c !== "social");
  const pin = "To view this content, open the following URL in your browser: https://www.pinterest.com/email/click/?user_id=1";
  const cases: [string, string, string, string, string, { unsub?: string }?][] = [
    ["promo", "Pinterest", "recommendations@discover.pinterest.com", "Marvel Wallpapers", pin],
    ["promo", "Pinterest", "pinbot@explore.pinterest.com", "Porsche GT3", pin],
    ["promo", "Pinterest", "someone@pinterest.com", "Cat Wallpapers", pin],
    ["promo", "Uniform Shop", "hey@e.uniform.example", "The winter sale is on", "40% off everything until Sunday. View in your browser"],
    ["news", "The Dense Week", "maya@dense.example", "Why maps lie", "View this email in your browser. This week we look at maps."],
    ["other", "Alliance Alumni Association", "alumni@alliance.example", "Reminder: Claim Your Account on Alliance Alumni Association network", "Dear alumni"],
    ["other", "Pinterest", "hi@account.pinterest.com", "Your account settings were updated", pin],
    ["other", "Vercel", "ship@vercel.com", "Your deployment is ready", "The build finished"],
    ["important", "Microsoft account team", "account-security-noreply@accountprotection.microsoft.com", "Personal Microsoft account security code", "Please use the following security code"],
    ["important", "Vercel", "no-reply@vercel.com", "Your Vercel security code: 747558", ""],
    ["important", "Vercel", "no-reply@vercel.com", "New sign-in detected on your Vercel account", ""],
    ["important", "Resend", "hi@resend.com", "New sign-in attempt on your Resend account", ""],
    ["important", "", "aadhaar@uidai.gov.example", "OTP Generated", "Dear resident"],
    ["important", "Noor Haddad", "noor.haddad@gmail.com", "Invitation: Planning sync @ Sat Jan 2, 2027 11am - 11:30am (CET)", ""],
    ["important", "Priya Raman", "priya@stripe.com", "Quick question", "Do you have ten minutes?"],
    ["important", "Jane Doe", "hi@janedoe.com", "Your talk", "I loved it"],
    ["important", "Lena", "lena@lena.dev", "Dinner?", "Are you free on Friday?"],
    ["important", "Sam Park", "sam@mail.uni.example", "Notes", "Here are the notes"],
    ["important", "Maya Okafor", "maya@northwind.studio", "Discount for the venue?", "They offer 20% off, shall we take it? I opened the link in my browser."],
    ["important", "Pinterest", "ana@pinterest.com", "Re: our call", "Thanks for your time"],
  ];
  for (const [want, name, email, subject, snippet, o] of cases) assert.equal(tab(name, email, subject, snippet, o), want, `${name}: ${subject}`);
});

test("receipts, banks and social networks are known for what they are", () => {
  const kind = (name: string, email: string, subject: string, snippet = "", unsub = false) =>
    tabOf({ from: { name, email }, subject, snippet, ...(unsub ? { unsub: {} } : {}), cat: classify({ fromEmail: email, subject, listUnsubscribe: unsub ? "<https://x.example/u>" : undefined }) });
  const cases: [string, string, string, string, string, boolean?][] = [
    ["money", "Harbor Bank", "statements@harborbank.example", "Your account statement for November 2026", "Dear customer", true],
    ["money", "Harbor Bank", "alerts@harborbank.example", "You have done a UPI transaction", "Rs 200 was debited"],
    ["money", "Corner Shop", "orders@cornershop.example", "Your order #1042 has shipped", "Track it here"],
    ["money", "Stripe", "receipts@stripe.com", "Your receipt from Dense Week #2201-3321", "Amount paid $8.00"],
    ["social", "LinkedIn", "messages-noreply@linkedin.com", "Ana just messaged you", "View message", true],
    ["social", "Instagram", "no-reply@mail.instagram.com", "See what you missed", "", true],
    ["other", "Hiring at Fern", "no-reply@jobs.example", "Thanks for applying to Fern ☎️", "We will read it soon"],
    ["news", "Byte Digest", "digest@bytes.example", "Crude oil import bill rises", "This week in numbers", true],
    ["promo", "Blue Jet", "hello@marketing.bluejet.example", "Fly home for the holidays", "Book now", true],
    ["promo", "Blue Jet", "hello@bluejet.example", "48-hour sale on every route", "Book now", true],
    ["important", "Ana Lima", "ana@lima.example", "Invoice for the garden work", "Hi, here is my invoice, thank you!"],
    ["important", "Harbor Bank", "no-reply@harborbank.example", "Your one-time password is 552901", "Do not share it"],
    ["important", "", "calendar-notification@calendar.example", "Cancelled event: Planning sync @ Mon Jan 4, 2027 3pm", "This event was cancelled"],
  ];
  for (const [want, name, email, subject, snippet, unsub] of cases) assert.equal(kind(name, email, subject, snippet, unsub), want, `${name}: ${subject}`);
});

test("mail for a tab that is hidden lands in the next best one", () => {
  const shown = (...on: string[]) => (c: string) => on.includes(c);
  assert.equal(landing("money", "Your receipt", shown("important", "other")), "other");
  assert.equal(landing("money", "Your bill is due on Friday", shown("important", "other")), "important");
  assert.equal(landing("money", "Your bill is due on Friday", shown("important", "other", "money")), "money");
  assert.equal(landing("social", "Ana messaged you", shown("important", "other")), "other");
  assert.equal(landing("promo", "Sale", shown("important", "other", "news")), "news");
  assert.equal(landing("promo", "Sale", shown("important", "other")), "other");
  assert.equal(landing("news", "Digest", shown("important")), "important");
});
