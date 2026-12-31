import { createHmac, randomInt, randomUUID } from "node:crypto";
import { and, desc, eq, gt } from "drizzle-orm";
import nodemailer from "nodemailer";
import { allow, type Db } from "./db/index.ts";

/** Koel's own emails. The only ones there are: a code for somebody who starts, or starts over. */
export type Letter = { to: string; subject: string; text: string; html: string };
export type Postman = (letter: Letter) => Promise<void>;

/** Any mail service with SMTP will do. Without one, Koel sends no emails and asks for no codes. */
export function envPostman(env: Record<string, string | undefined> = process.env): Postman | undefined {
  const { KOEL_SMTP_URL: url, KOEL_MAIL_FROM: from } = env;
  if (!url || !from) return undefined;
  const here = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(url).hostname);
  const transport = nodemailer.createTransport({ url, requireTLS: !here && !url.startsWith("smtps:"), connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000, disableFileAccess: true, disableUrlAccess: true });
  return async ({ to, ...letter }) => {
    await transport.sendMail({ ...letter, from, to: { name: "", address: to }, headers: { "Auto-Submitted": "auto-generated" } });
  };
}

/** `join` makes a login. `erase` also removes the one that is there, for someone who lost both keys to it. */
export type Purpose = "join" | "erase";
const LIFE = 10 * 60_000;

const page = (lines: string[], code?: string) =>
  `<!doctype html><html lang="en"><body style="margin:0;padding:32px 20px;background:#fff;color:#111;font:15px/1.6 -apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"><div style="max-width:440px;margin:0 auto"><p style="margin:0 0 24px;font-weight:600">Koel</p>${code ? `<p style="margin:0 0 24px;font:600 34px/1.1 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.18em">${code}</p>` : ""}${lines.map((l) => `<p style="margin:0 0 14px">${l.replace(/https:\/\/\S+/g, (u) => `<a href="${u}" style="color:#111">${u}</a>`)}</p>`).join("")}</div></body></html>`;

const letter = (to: string, subject: string, lines: string[], code?: string): Letter => ({ to, subject, text: [...(code ? [code] : []), ...lines].join("\n\n") + "\n", html: page(lines, code) });

export type Codes = {
  /** Emails a code, or says that there is a login already. Whoever asked is told the same either way. */
  send(why: Purpose, email: string, taken: boolean): Promise<void>;
  /** Whether this is the code. It works once. */
  take(why: Purpose, email: string, code: string): Promise<boolean>;
};

export function createCodes(db: Db, secret: string, post: Postman, home = ""): Codes {
  const { q, t } = db;
  const name = (why: Purpose, email: string) => `code:${why}:${email}`;
  const seal = (why: Purpose, email: string, code: string) => createHmac("sha256", secret).update(`${name(why, email)}:${code}`).digest("base64url");
  return {
    async send(why, email, taken) {
      if (why === "join" && taken) {
        return post(letter(email, "You already have a Koel login", [
          "Somebody, probably you, tried to make a Koel login with this address. There is one already, so nothing was changed.",
          home ? `Sign in at ${home}/app` : "Sign in with your master password.",
          'If you lost your password, choose "Forgot it?" there. If this was not you, you can ignore this email.',
        ]));
      }
      const code = String(randomInt(1_000_000)).padStart(6, "0");
      const now = new Date();
      await q.delete(t.verifications).where(eq(t.verifications.identifier, name(why, email)));
      await q.insert(t.verifications).values({ id: randomUUID(), identifier: name(why, email), value: seal(why, email, code), expiresAt: new Date(+now + LIFE), createdAt: now, updatedAt: now });
      await post(why === "erase" && taken
        ? letter(email, `${code} is your code to start over`, [
          "This code erases your Koel login and makes a new one. Your list of accounts, profiles, snippets, reminders and settings will be gone for good. Your mail stays with your email providers.",
          "It works for 10 minutes. If you did not ask for it, do not give it to anybody. Nothing happens without it.",
        ], code)
        : letter(email, `${code} is your Koel code`, [
          "Type this code in Koel to finish making your login. It works for 10 minutes.",
          "If you did not ask for it, you can ignore this email.",
        ], code));
    },
    async take(why, email, code) {
      const [row] = await q.select({ id: t.verifications.id }).from(t.verifications)
        .where(and(eq(t.verifications.identifier, name(why, email)), gt(t.verifications.expiresAt, new Date()))).orderBy(desc(t.verifications.createdAt)).limit(1);
      // Five guesses for each code, so nobody can try them all.
      if (!row || !(await allow(db, `guess:${row.id}`, 5, LIFE))) return false;
      const gone = await q.delete(t.verifications).where(and(eq(t.verifications.id, row.id), eq(t.verifications.value, seal(why, email, code)))).returning({ id: t.verifications.id });
      return gone.length === 1;
    },
  };
}
