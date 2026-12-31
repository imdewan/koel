/** Two mailboxes with some mail in them, and an outgoing server, for trying the real app by hand. Needs the test Dovecot. */
import { deliver, startSmtp } from "./world.ts";

const work = process.argv[2] ?? "alex@work.local";
const home = process.argv[3] ?? "alex@home.local";
const ago = (hours: number) => new Date(Date.now() - hours * 3600_000);
const mail = (from: string, to: string, subject: string, body: string, hours: number, extra = "") =>
  `From: ${from}\nTo: ${to}\nSubject: ${subject}\nDate: ${ago(hours).toUTCString()}\nMessage-ID: <${Math.random().toString(36).slice(2)}@seed.local>\n${extra}MIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\n\n${body}\n`;

const smtp = await startSmtp(41587, true);
if (!process.argv.includes("--no-seed")) {
  await deliver(work, mail("Maya Okafor <maya@work.local>", work, "Launch checklist", "Hi Alex,\n\nCan you look at the last two items before Thursday?\n\nMaya", 1), "INBOX", [], ago(1));
  await deliver(work, mail("Theo Lindqvist <theo@work.local>", work, "Export bug: found it", "It was the time zone after all.\n\nTheo", 3), "INBOX", [], ago(3));
  await deliver(work, mail("GitHub <notifications@github.com>", work, "[magpie] Build passed", "All checks passed.", 5, "List-Id: <magpie.github.com>\n"), "INBOX", ["\\Seen"], ago(5));
  for (let i = 0; i < 60; i++) await deliver(work, mail(`Person ${i} <p${i}@work.local>`, work, `Older note ${i}`, `Body of note ${i}.`, 24 + i * 7), "INBOX", ["\\Seen"], ago(24 + i * 7));
  await deliver(home, mail("Mum <mum@home.local>", home, "Sunday lunch", "Are you still coming on Sunday?\n\nLove, Mum", 2), "INBOX", [], ago(2));
  await deliver(home, mail("The Slow Kitchen <news@slowkitchen.local>", home, "A soup for the last week of the year", "White bean and lemon.", 6, "List-Unsubscribe: <mailto:out@slowkitchen.local>\nPrecedence: bulk\n"), "INBOX", [], ago(6));
}
console.log(`Ready: ${work} and ${home}, outgoing on ${smtp.port}`);
