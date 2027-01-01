import { noteId } from "../../shared/automations.ts";
import { classify } from "../../shared/classify.ts";
import { emptyVault, type Account, type Address, type Body, type Folder, type Header, type MailOpResult, type Outgoing, type Sorted, type Vault } from "../../shared/types.ts";
import { ApiError, type MailApi } from "./api.ts";

/** A made-up mailbox that lives in memory. It answers exactly as the server would, so the demo is the real app. */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const FOLDERS: Folder[] = [
  { path: "INBOX", name: "Inbox", role: "inbox" }, { path: "Archive", name: "Archive", role: "archive" }, { path: "Sent", name: "Sent", role: "sent" },
  { path: "Drafts", name: "Drafts", role: "drafts" }, { path: "Trash", name: "Trash", role: "trash" }, { path: "Junk", name: "Junk", role: "junk" }, { path: "Receipts", name: "Receipts" },
];

type Stored = { h: Header; body: Omit<Body, "uid">; files: Record<string, Blob> };
type Box = { next: number; modseq: number; mail: Map<number, Stored> };
const boxes = new Map<string, Box>();
const box = (acc: string, path: string): Box => {
  const key = `${acc}|${path}`;
  let b = boxes.get(key);
  if (!b) boxes.set(key, (b = { next: 1, modseq: 1, mail: new Map() }));
  return b;
};

let serial = 0;
type Line = { from?: Address; me?: boolean; ago: number; text?: string; html?: string; files?: [string, string, number][] };

function add(acc: Account, path: string, o: { subject: string; from: Address; to: Address[]; cc?: Address[]; ago: number; text?: string; html?: string; refs?: string[]; seen?: boolean; starred?: boolean; draft?: boolean; cat?: Sorted; unsub?: boolean; files?: [string, string, number][]; mid?: string }): string {
  const b = box(acc.id, path);
  const uid = b.next++;
  const mid = o.mid ?? `demo-${++serial}@koel.email`;
  const plain = o.text ?? (o.html ?? "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  b.mail.set(uid, {
    h: {
      uid, mid, refs: o.refs ?? [], from: o.from, to: o.to, cc: o.cc ?? [], subject: o.subject, date: Date.now() - o.ago, seen: !!o.seen, starred: !!o.starred, answered: false, draft: !!o.draft,
      snippet: plain.replace(/\s+/g, " ").slice(0, 180), files: o.files?.length ?? 0, size: plain.length,
      cat: o.cat ?? classify({ fromEmail: o.from.email, subject: o.subject, listUnsubscribe: o.unsub ? "x" : undefined }),
      ...(o.unsub ? { unsub: { http: "https://example.com/unsubscribe", oneClick: true } } : {}),
    },
    body: { ...(o.html ? { html: o.html } : {}), text: o.text ?? plain, attachments: (o.files ?? []).map(([name, type, size], i) => ({ part: String(i + 2), name, type, size, inline: false })) },
    files: {},
  });
  b.modseq++;
  return mid;
}

const P = (name: string, email: string): Address => ({ name, email });
const maya = P("Maya Okafor", "maya@northwind.studio");
const theo = P("Theo Lindqvist", "theo@northwind.studio");
const priya = P("Priya Raman", "priya@halcyon.vc");
const jonas = P("Jonas Weber", "jonas@fieldnote.app");
const lena = P("Lena Fischer", "lena@fieldnote.app");
const sam = P("Sam Park", "sam@parkarchitects.co");
const mum = P("Mum", "ruth.ellis@example.com");
const nadia = P("Nadia Haddad", "nadia.h@example.com");
const oli = P("Oliver Tran", "oli.tran@example.com");

const card = (title: string, body: string, button: string) => `<div style="background:#f4f4f4;padding:32px 16px"><table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px"><tr><td style="padding:36px 32px;font-family:Helvetica,Arial,sans-serif;color:#111">
<p style="margin:0 0 20px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#888">${title}</p>${body}<p style="margin:28px 0 0"><a href="https://example.com" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-size:14px">${button}</a></p></td></tr></table>
<img src="https://list-manage.com/track/open.php?u=1" width="1" height="1" alt=""></div>`;

function seed(work: Account, side: Account, home: Account): void {
  const conversation = (a: Account, path: string, subject: string, who: Address, lines: Line[], extra: { seen?: boolean; starred?: boolean; cc?: Address[]; cat?: Sorted } = {}) => {
    const me = P(a.name, a.email);
    const refs: string[] = [];
    lines.forEach((l, i) => {
      const newest = i === lines.length - 1;
      const mid = add(a, l.me ? "Sent" : path, {
        subject: i ? `Re: ${subject}` : subject, from: l.me ? me : (l.from ?? who), to: l.me ? [who] : [me], cc: extra.cc, ago: l.ago, text: l.text, html: l.html, refs: [...refs], files: l.files,
        seen: l.me || !newest || extra.seen, starred: newest && extra.starred, cat: extra.cat,
      });
      refs.push(mid);
    });
  };

  conversation(work, "INBOX", "Launch checklist for Thursday", maya, [
    { ago: 26 * HOUR, text: "Hi Alex,\n\nHere is where we are for Thursday:\n\n- Pricing page is final\n- Onboarding copy needs one more pass\n- Theo is fixing the export bug\n\nCan you own the announcement email?\n\nMaya" },
    { me: true, ago: 25 * HOUR, text: "Yes, I'll have a draft to you by tomorrow lunch.\n\nAlex" },
    { ago: 14 * MIN, text: "Perfect, thank you.\n\nOne change: legal wants the word \"beta\" in the first paragraph. Everything else on the list is done, so your draft is the last thing we are waiting on.\n\nCould you send it before 3?\n\nMaya", files: [["launch-checklist.pdf", "application/pdf", 184_320]] },
  ], { cc: [theo] });
  conversation(work, "INBOX", "Export bug: found it", theo, [
    { ago: 48 * MIN, text: "It was the time zone after all. We were writing local time and reading UTC, so anything exported after 6:30 pm landed on the wrong day.\n\nFix is up. Could you take a look when you have ten minutes? It's 40 lines, most of it tests.\n\nTheo" },
  ]);
  conversation(work, "INBOX", "Intro: Alex <> Jonas", priya, [
    { ago: 2 * HOUR, text: "Alex, meet Jonas, who runs Fieldnote. They are rebuilding their research tool and I immediately thought of your team.\n\nJonas, Alex led the redesign I showed you last week.\n\nI'll let you two take it from here.\n\nPriya" },
  ], { cc: [jonas] });
  conversation(work, "INBOX", "Contract, second draft", sam, [
    { ago: 3 * DAY, text: "Attached is the first draft. Section 4 is the one to read closely.\n\nSam", files: [["contract-v1.pdf", "application/pdf", 240_000]] },
    { me: true, ago: 2 * DAY, text: "Thanks Sam. Two notes: we need 30 days on termination rather than 14, and the payment schedule should follow milestones.\n\nAlex" },
    { ago: 5 * HOUR, text: "Both changes are in. If it reads well to you, sign on page 9 and we can start on Monday.\n\nSam", files: [["contract-v2.pdf", "application/pdf", 244_120]] },
  ], { starred: true });
  conversation(work, "INBOX", "Friday demo: who is presenting?", lena, [
    { ago: 7 * HOUR, text: "We have three slots and two volunteers. Would you show the new search? Five minutes is plenty.\n\nLena" },
  ], { seen: true });
  conversation(work, "INBOX", "Notes from the customer call", maya, [
    { ago: 22 * HOUR, html: "<p>Three things came up more than once:</p><ol><li><b>Speed.</b> They notice it on day one and mention it unprompted.</li><li><b>Shared inboxes.</b> Two of the five asked.</li><li><b>Exports.</b> Everyone wants CSV.</li></ol><p>Recording and transcript are in the usual folder. I'd start with the second one.</p><p>Maya</p>" },
  ], { seen: true });
  conversation(work, "INBOX", "Proofs for the launch poster", P("Kenji Mori", "kenji@moriprint.example"), [
    { ago: 27 * HOUR, text: "Hi Alex,\n\nTwo proofs attached. The first has the deeper black you asked for, the second is closer to the screen version. I would print the first.\n\nIf you tell me by Friday, the posters are with you on Tuesday.\n\nKenji", files: [["poster-proof-a.pdf", "application/pdf", 912_000], ["poster-proof-b.pdf", "application/pdf", 905_000]] },
  ], { seen: true, starred: true });
  conversation(work, "INBOX", "Offline mode: one open question", theo, [
    { ago: 33 * HOUR, text: "What should happen when you archive something offline and somebody replies before you are back?\n\nI think it should return to the inbox, as it does online. Shout if you disagree, otherwise I'll build it that way.\n\nTheo" },
  ], { seen: true });
  conversation(work, "INBOX", "Lunch for Amara's first day", lena, [
    { ago: 46 * HOUR, text: "Amara starts on Monday. I booked a table for six at half past twelve, the place with the long windows.\n\nAre you in?\n\nLena" },
    { me: true, ago: 45 * HOUR, text: "I'm in. See you there.\n\nAlex" },
    { ago: 44 * HOUR, text: "Lovely. I'll let them know.\n\nLena" },
  ], { seen: true });
  conversation(work, "INBOX", "Numbers for the board deck", priya, [
    { ago: 52 * HOUR, text: "Could you send me three numbers by the end of the week: active teams, how many came back after a month, and the one you are proudest of?\n\nPriya" },
  ], { seen: true });
  conversation(work, "INBOX", "Workshop dates", jonas, [
    { ago: 4 * DAY, text: "Would the 14th or the 21st suit you better? We have the big room on both days.\n\nJonas" },
    { me: true, ago: 4 * DAY - 2 * HOUR, text: "The 21st, please.\n\nAlex" },
    { ago: 3 * DAY, text: "Booked. Bring the good pens.\n\nJonas" },
  ], { seen: true });
  conversation(side, "INBOX", "Invoice 0142", P("Fieldnote Accounts", "accounts@fieldnote.app"), [
    { ago: 9 * HOUR, text: "Hello Alex,\n\nInvoice 0142 has been approved and will be paid on the 5th.\n\nFieldnote Accounts", files: [["remittance-0142.pdf", "application/pdf", 61_440]] },
  ], { cat: "important" });
  conversation(side, "INBOX", "Speaking at Type & Tools in March?", P("Ines Duarte", "ines@typeandtools.org"), [
    { ago: 30 * HOUR, text: "Hi Alex,\n\nWe are putting together the programme for March and would love a talk from you about designing for the keyboard. 25 minutes, about 300 people, travel covered.\n\nCould you let me know by the 12th?\n\nInes" },
  ]);

  const robots: [Account, Address, string, string, number, boolean][] = [
    [work, P("GitHub", "notifications@github.com"), "[northwind/app] Fix export time zone (PR 418)", "theo requested your review on this pull request. 3 files changed, 41 additions and 12 deletions.", 46 * MIN, false],
    [work, P("Linear", "notifications@linear.app"), "NOR-212 was moved to Done", "Theo moved \"Exports land on the wrong day\" from In Review to Done.", 90 * MIN, false],
    [work, P("Vercel", "notifications@vercel.com"), "Deployment ready: northwind-app", "Your production deployment finished in 48 seconds.", 3 * HOUR, true],
    [work, P("Calendar", "calendar-notification@example.com"), "Reminder: Design review at 4:00 pm", "Design review with Maya, Theo and Lena. Room 2 or video.", 4 * HOUR, true],
    [side, P("Stripe", "notifications@stripe.com"), "You received a payment of $2,400.00", "Fieldnote GmbH paid invoice 0139. The money should arrive in two days.", 28 * HOUR, true],
    [home, P("Cloudline Bank", "alerts@cloudlinebank.example"), "Your statement is ready", "Your December statement is ready to view. No action is needed.", 6 * HOUR, false],
    [home, P("Parcel", "updates@parcel.example"), "Out for delivery today", "Your package will arrive between 2:15 and 4:15 pm.", 3 * HOUR, false],
    [home, P("City Library", "noreply@library.example"), "Two holds are ready to collect", "The Peregrine and A Field Guide to Getting Lost are waiting for you until Saturday.", 31 * HOUR, true],
  ];
  for (const [a, from, subject, text, ago, seen] of robots) add(a, "INBOX", { subject, from, to: [P(a.name, a.email)], text, ago, seen, cat: "other" });
  add(home, "INBOX", { subject: "Your verification code is 481 920", from: P("Cloudline Bank", "noreply@cloudlinebank.example"), to: [P(home.name, home.email)], text: "Your verification code is 481 920. It expires in 10 minutes. We will never call you to ask for it.", ago: 4 * MIN });

  const news: [Account, Address, string, string, string, number][] = [
    [work, P("Dense Discovery", "hello@densediscovery.example"), "Issue 371: small tools, long lives", card("Issue 371", "<h1 style=\"margin:0 0 14px;font-size:26px;line-height:1.2\">Small tools, long lives</h1><p style=\"margin:0;font-size:15px;line-height:1.6;color:#444\">Why the software people keep for ten years tends to do one thing, start instantly and never move the buttons.</p>", "Read the issue"), "", 5 * HOUR],
    [work, P("Frontend Weekly", "newsletter@frontendweekly.example"), "View transitions, everywhere at last", card("This week", "<h1 style=\"margin:0 0 14px;font-size:24px\">View transitions, everywhere at last</h1><p style=\"margin:0;font-size:15px;line-height:1.6;color:#444\">Plus: scoped styles in practice, and a very fast list with no library.</p>", "Open in browser"), "", 27 * HOUR],
    [home, P("The Slow Kitchen", "newsletter@slowkitchen.example"), "A soup for the last week of the year", card("Recipe", "<h1 style=\"margin:0 0 14px;font-size:24px\">White bean and lemon soup</h1><p style=\"margin:0;font-size:15px;line-height:1.6;color:#444\">Forty minutes, one pot, and better the next day.</p>", "Get the recipe"), "", 8 * HOUR],
    [home, P("Night Sky", "digest@nightsky.example"), "What to look for in January", card("January", "<h1 style=\"margin:0 0 14px;font-size:24px\">Four planets before dawn</h1><p style=\"margin:0;font-size:15px;line-height:1.6;color:#444\">Look east about an hour before sunrise. No telescope needed.</p>", "See the map"), "", 33 * HOUR],
  ];
  const offers: [Account, Address, string, string, number][] = [
    [home, P("Linen & Oak", "hello@linenandoak.example"), "20% off everything until Sunday", card("Winter sale", "<h1 style=\"margin:0 0 14px;font-size:24px\">20% off everything</h1><p style=\"margin:0;font-size:15px;line-height:1.6;color:#444\">Sheets, blankets and towels. The price drops in your basket, no code needed.</p>", "Shop the sale"), 5 * HOUR],
    [work, P("Typefoundry", "news@typefoundry.example"), "Last chance: 40% off all families", card("Ends tonight", "<h1 style=\"margin:0 0 14px;font-size:24px\">40% off all families</h1><p style=\"margin:0;font-size:15px;line-height:1.6;color:#444\">Every licence, every weight. Back to full price at midnight.</p>", "See the families"), 8 * HOUR],
  ];
  for (const [a, from, subject, html, ago] of offers) add(a, "INBOX", { subject, from, to: [P(a.name, a.email)], html, ago, unsub: true, cat: "news" });
  for (const [a, from, subject, html, , ago] of news) add(a, "INBOX", { subject, from, to: [P(a.name, a.email)], html, ago, unsub: true, cat: "news", seen: ago > 26 * HOUR });

  conversation(home, "INBOX", "Sunday lunch", mum, [
    { ago: 35 * MIN, text: "Hello love,\n\nAre you still coming on Sunday? Your aunt is bringing the good pudding, so I would.\n\nLet me know if you want picking up from the station.\n\nMum x" },
  ]);
  conversation(home, "INBOX", "Cabin weekend, dates?", nadia, [
    { ago: 2 * DAY, text: "The cabin is free on the 17th and the 24th. Sleeps six. Who's in?\n\nNadia" },
    { from: oli, ago: 26 * HOUR, text: "24th for me. I can drive and I have room for two.\n\nOli" },
    { ago: 4 * HOUR, text: "24th it is, unless Alex objects. Speak now!\n\nNadia" },
  ], { cc: [oli] });
  conversation(home, "INBOX", "Your old bike", oli, [
    { ago: 29 * HOUR, text: "Is the blue one still for sale? My sister is looking and I told her you barely rode it.\n\nOli" },
  ], { seen: true });

  conversation(work, "Archive", "Welcome to the team, Lena", maya, [{ ago: 9 * DAY, text: "Please say hello to Lena, who joins us today from Fieldnote to lead research." }], { seen: true });
  conversation(work, "Archive", "Q3 numbers", theo, [{ ago: 40 * DAY, text: "Up 18 percent on last quarter. Details in the sheet.", files: [["q3.csv", "text/csv", 8_200]] }], { seen: true });
  conversation(home, "Archive", "Photos from the lake", nadia, [{ ago: 60 * DAY, text: "Finally sorted these. The one of you falling in is my favourite." }], { seen: true });
  add(home, "Receipts", { subject: "Your receipt from Corner Books", from: P("Corner Books", "receipts@cornerbooks.example"), to: [P(home.name, home.email)], text: "Total: $34.50. Thank you for shopping with us.", ago: 12 * DAY, seen: true, cat: "other" });
  add(work, "Drafts", { subject: "Announcement: Northwind 2.0 (beta)", from: P(work.name, work.email), to: [maya], text: "Hi everyone,\n\nToday we are opening the beta of Northwind 2.0.", ago: 3 * HOUR, seen: true, draft: true });
}

/** Extra mail for measuring speed: open the demo with ?demo=20000. */
function bulk(accounts: Account[], count: number): void {
  const first = ["Ava", "Noah", "Mia", "Leo", "Zoe", "Kai", "Ivy", "Max", "Uma", "Finn", "Ada", "Hugo", "Nora", "Omar", "Rosa", "Wren"];
  const last = ["Ahmed", "Brandt", "Costa", "Dubois", "Eriksen", "Fontaine", "Garcia", "Hoang", "Ito", "Jensen", "Kaur", "Lopez", "Mbeki", "Novak", "Osei", "Petrov"];
  const topics = ["Budget review", "Travel plans", "Design feedback", "Quarterly report", "Contract question", "Hiring update", "Release notes", "Workshop agenda", "Invoice", "Research summary", "Site visit", "Photos"];
  for (let i = 0; i < count; i++) {
    const a = accounts[i % accounts.length];
    const n = `${first[(i * 7) % 16]} ${last[(i * 11) % 16]}`;
    const cat = (["important", "important", "other", "news"] as const)[i % 4];
    add(a, i % 3 ? "Archive" : "INBOX", {
      subject: `${topics[(i * 5) % 12]} ${1000 + i}`, from: P(n, `${n.toLowerCase().replace(" ", ".")}@example.com`), to: [P(a.name, a.email)], ago: DAY + i * 11 * MIN, seen: i % 5 !== 0, cat,
      text: `Hello,\n\nHere is the latest on ${topics[(i * 5) % 12].toLowerCase()}. The main point is number ${i}, and there is more detail further down.\n\n${n}`,
    });
  }
}

export function demoVault(): Vault {
  const v = emptyVault();
  const t = Date.now();
  const acc = (id: string, profileId: string, email: string, provider: string, order: number): Account => ({
    id, profileId, email, name: "Alex Ellis", provider, order, t, signature: "", imap: { host: "demo", port: 993, security: "tls" }, smtp: { host: "demo", port: 465, security: "tls" }, auth: { type: "password", user: email, pass: "" },
  });
  v.profiles = [{ id: "work", name: "Work", seed: 7, order: 0, t }, { id: "home", name: "Personal", seed: 21, order: 1, t }];
  v.accounts = [acc("a1", "work", "alex@northwind.studio", "gmail", 0), acc("a2", "work", "hello@alexellis.example", "fastmail", 1), acc("a3", "home", "alex.ellis@example.com", "icloud", 2)];
  v.snippets = [
    { id: "s1", name: "Thanks, will review", body: "Hi {first},\n\nThank you for sending this. I'll read it today and come back to you by tomorrow.\n\nAlex", t },
    { id: "s2", name: "Book a call", body: "Hi {first},\n\nHappy to talk. Here are three times that work for me this week:\n\n- \n- \n- \n\nAlex", t },
  ];
  v.splits = [{ id: "sp1", profileId: "work", name: "GitHub", query: "from:github.com", order: 0, t }];
  v.tags = [
    { id: "g1", name: "Needs reply", color: "clay", what: "A person wrote to me and is waiting for my answer or decision.", auto: true, reply: true, order: 0, t },
    { id: "g2", name: "Receipts", color: "moss", what: "Receipts, invoices, bills and payment confirmations.", auto: true, order: 1, t },
    { id: "g3", name: "Travel", color: "blue", what: "Flights, trains, hotels, bookings and changes to a trip.", auto: true, order: 2, t },
  ];
  v.automations = [
    { id: "r1", name: "Receipts", on: true, accounts: [], tests: [{ field: "subject", value: "receipt, invoice" }], acts: [{ do: "tag", tag: "g2" }], order: 0, t },
    { id: "r2", name: "Quiet GitHub", on: true, accounts: [], tests: [{ field: "from", value: "github.com" }, { field: "subject", value: "merged" }], acts: [{ do: "read" }, { do: "done" }], order: 1, t },
  ];
  tagDemo(v);
  return v;
}
/** The tags that automations and AI would have put on this mail by now. */
function tagDemo(v: Vault): void {
  const t = Date.now();
  for (const [key, b] of boxes) {
    const [acc, path] = key.split("|");
    if (path !== "INBOX") continue;
    for (const { h } of b.mail.values()) {
      const g = [/receipt|invoice|payment/i.test(h.subject) ? "g2" : "", /flight|booking|hotel|boarding|train/i.test(h.subject) ? "g3" : "", h.cat === "important" && !h.seen && [maya, priya, sam, jonas].some((p) => p.email === h.from.email) ? "g1" : ""].filter(Boolean);
      if (g.length) v.noted.push({ id: noteId(acc, h.mid), g, s: 1, ...(g.includes("g2") ? { r: ["r1"] } : {}), t });
    }
  }
}

export function demoMail(extra = 0): MailApi {
  boxes.clear();
  serial = 0;
  const v = demoVault();
  seed(v.accounts[0], v.accounts[1], v.accounts[2]);
  if (extra) bulk(v.accounts, extra);
  const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
  const guard = () => {
    if (!navigator.onLine) throw new ApiError("You seem to be offline.", 0);
  };
  const file = (a: Account, path: string, m: Outgoing, mid: string, draft: boolean) => {
    add(a, path, { mid, subject: m.subject, from: m.from, to: m.to, cc: m.cc, ago: 0, html: m.html, text: m.text, refs: m.references, seen: true, draft, cat: "important", files: m.attachments.map((f) => [f.name, f.type, f.size]) });
    return box(a.id, path).next - 1;
  };

  return {
    async folders() {
      await wait(20);
      return FOLDERS;
    },
    async sync(a, folders) {
      await wait();
      guard();
      return folders.map(({ path, state, limit }) => {
        const b = box(a.id, path);
        const uids = [...b.mail.keys()];
        const hi = b.next - 1;
        const next = (lo: number) => ({ validity: "1", hi, lo, modseq: String(b.modseq), count: uids.length });
        if (!state) {
          const added = uids.slice(extra ? 0 : -limit).map((u) => ({ ...b.mail.get(u)!.h, uid: u }));
          return { path, reset: false, state: next(added.reduce((n, h) => Math.min(n, h.uid), hi + 1)), added, flags: [] };
        }
        const added = uids.filter((u) => u > state.hi).map((u) => ({ ...b.mail.get(u)!.h, uid: u }));
        const same = state.modseq === String(b.modseq);
        return {
          path, reset: false, state: next(state.lo), added,
          flags: same ? [] : uids.map((u) => { const { h } = b.mail.get(u)!; return [u, h.seen ? 1 : 0, h.starred ? 1 : 0, h.answered ? 1 : 0] as [number, 0 | 1, 0 | 1, 0 | 1]; }),
          present: same ? undefined : uids.map((u) => [u, u] as [number, number]),
        };
      });
    },
    async older() {
      return { headers: [], done: true };
    },
    async bodies(a, path, uids) {
      await wait(30);
      return uids.flatMap((uid) => {
        const m = box(a.id, path).mail.get(uid);
        return m ? [{ uid, ...m.body }] : [];
      });
    },
    async part(a, path, uid, part) {
      await wait();
      const f = box(a.id, path).mail.get(uid)?.body.attachments.find((x) => x.part === part);
      return (await import("./samples.ts")).sample(f?.name ?? "the file");
    },
    async ops(a, ops) {
      await wait(90);
      guard();
      return ops.map((op): MailOpResult => {
        const from = box(a.id, op.path);
        from.modseq++;
        if (op.op === "flag") {
          for (const uid of op.uids) {
            const h = from.mail.get(uid)?.h;
            if (!h) continue;
            for (const [list, on] of [[op.add, true], [op.remove, false]] as const) for (const f of list ?? []) {
              if (f === "\\Seen") h.seen = on;
              if (f === "\\Flagged") h.starred = on;
              if (f === "\\Answered") h.answered = on;
            }
          }
          return { ok: true };
        }
        if (op.op === "delete") {
          op.uids.forEach((u) => from.mail.delete(u));
          return { ok: true };
        }
        const to = FOLDERS.find((f) => f.role === op.to)?.path ?? op.to;
        const dest = box(a.id, to);
        dest.modseq++;
        const uidMap: [number, number][] = [];
        for (const uid of op.uids) {
          const m = from.mail.get(uid);
          if (!m) continue;
          from.mail.delete(uid);
          const next = dest.next++;
          dest.mail.set(next, m);
          uidMap.push([uid, next]);
        }
        return { ok: true, to, uidMap };
      });
    },
    async search() {
      await wait(250);
      return [];
    },
    async send(a, m) {
      await wait(350);
      guard();
      const mid = m.messageId ?? `demo-${++serial}@koel.email`;
      file(a, "Sent", m, mid, false);
      for (const to of [...m.to, ...m.cc, ...m.bcc]) {
        const own = v.accounts.find((x) => x.email === to.email);
        if (own) add(own, "INBOX", { mid, subject: m.subject, from: m.from, to: m.to, cc: m.cc, ago: 0, html: m.html, text: m.text, refs: m.references });
      }
      return { messageId: mid, filed: true };
    },
    async draft(a, m, replace) {
      await wait();
      if (replace) box(a.id, replace.path).mail.delete(replace.uid);
      const mid = `demo-${++serial}@koel.email`;
      return { path: "Drafts", uid: file(a, "Drafts", m, mid, true), messageId: mid };
    },
    async unsubscribe() {
      await wait(200);
      return { ok: true };
    },
    async pictures() {
      return {};
    },
  };
}

