/** Fill a test mailbox with many messages, to measure sync and cold start. */
import { raw } from "./world.ts";

const [user = "big@work.local", count = "5000"] = process.argv.slice(2);
const c = await raw(user);
const words = "launch invoice contract review design export meeting budget draft hiring report travel update question summary".split(" ");
const n = Number(count);
const t = Date.now();
for (let i = 0; i < n; i++) {
  const at = new Date(Date.now() - i * 1500_000);
  const w = words[i % words.length];
  await c.append("INBOX", `From: Person ${i % 400} <p${i % 400}@bulk.local>\r\nTo: ${user}\r\nSubject: About the ${w} ${i}\r\nDate: ${at.toUTCString()}\r\nMessage-ID: <bulk${i}.${t}@seed.local>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nNotes about the ${w}, number ${i}. Nothing urgent here.\r\n`, i % 9 ? ["\\Seen"] : [], at);
}
await c.logout();
console.log(`${n} messages in ${((Date.now() - t) / 1000).toFixed(1)} s`);
