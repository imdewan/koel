/** A small working mail world: a real Dovecot for IMAP, and an SMTP server that delivers into it. */
import { type Db, openPostgres, openSqlite } from "../../server/db/index.ts";
import { ImapFlow } from "imapflow";
import { SMTPServer } from "smtp-server";
import type { MailAccess } from "../../shared/types.ts";

export const PASS = "magpie-test";
export const IMAP_PORT = Number(process.env.TEST_IMAP_PORT ?? 41993);

export function access(user: string, smtpPort = 1): MailAccess {
  return {
    imap: { host: "localhost", port: IMAP_PORT, security: "tls" },
    smtp: { host: "localhost", port: smtpPort, security: "none" },
    auth: { type: "password", user, pass: PASS },
  };
}

export async function raw(user: string): Promise<ImapFlow> {
  const c = new ImapFlow({
    host: "localhost", port: IMAP_PORT, secure: true, auth: { user, pass: PASS }, logger: false, tls: { rejectUnauthorized: false },
  });
  c.on("error", () => {});
  await c.connect();
  return c;
}

export async function deliver(user: string, source: string, path = "INBOX", flags: string[] = [], date = new Date()): Promise<void> {
  const c = await raw(user);
  await c.append(path, source.replace(/\r?\n/g, "\r\n"), flags, date);
  await c.logout();
}

export function startSmtp(port = 0, starttls = false): Promise<{ port: number; sent: { from: string; to: string[]; raw: string }[]; close: () => Promise<void> }> {
  const sent: { from: string; to: string[]; raw: string }[] = [];
  const server = new SMTPServer({
    disabledCommands: starttls ? [] : ["STARTTLS"],
    allowInsecureAuth: true,
    onAuth: (auth, _s, cb) => (auth.password === PASS ? cb(null, { user: auth.username }) : cb(new Error("Invalid credentials"))),
    onData(stream, session, cb) {
      const chunks: Buffer[] = [];
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("end", async () => {
        const text = Buffer.concat(chunks).toString("latin1");
        const to = session.envelope.rcptTo.map((r) => r.address);
        sent.push({ from: session.envelope.mailFrom ? session.envelope.mailFrom.address : "", to, raw: text });
        try {
          for (const rcpt of to) {
            const c = await raw(rcpt);
            await c.append("INBOX", Buffer.concat(chunks), [], new Date());
            await c.logout();
          }
          cb();
        } catch (err) {
          cb(err as Error);
        }
      });
    },
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const at = (server.server.address() as { port: number }).port;
      resolve({ port: at, sent, close: () => new Promise((done) => server.close(() => done())) });
    });
  });
}

let n = 0;
export const user = (name: string) => `${name}${Date.now().toString(36)}${process.pid.toString(36)}${n++}@test.local`;

/** SQLite in memory, or the Postgres named by TEST_DATABASE_URL. */
export async function openTestDb(): Promise<Db> {
  if (!process.env.TEST_DATABASE_URL) return openSqlite(":memory:");
  const db = await openPostgres(process.env.TEST_DATABASE_URL);
  // Counters outlive a run there, and a few runs in one hour would be too many sign-ups.
  await db.q.delete(db.t.limits);
  return db;
}
