import { createHmac, randomInt, randomUUID } from "node:crypto";
import { and, desc, eq, gt } from "drizzle-orm";
import { allow, type Db } from "./db/index.ts";
import { letters, type Postman } from "./letters.ts";

/** `join` makes a login. `erase` also removes the one that is there, for someone who lost both keys to it. */
export type Purpose = "join" | "erase";
const LIFE = 10 * 60_000;

export type Codes = {
  /** Emails a code, or says that there is a login already. Whoever asked is told the same either way. */
  send(why: Purpose, email: string, taken: boolean): Promise<void>;
  /** Whether this is the code. It works once. */
  take(why: Purpose, email: string, code: string): Promise<boolean>;
};

export function createCodes(db: Db, secret: string, post: Postman, home = ""): Codes {
  const { q, t } = db;
  const say = letters(home);
  const name = (why: Purpose, email: string) => `code:${why}:${email}`;
  const seal = (why: Purpose, email: string, code: string) => createHmac("sha256", secret).update(`${name(why, email)}:${code}`).digest("base64url");
  return {
    async send(why, email, taken) {
      if (why === "join" && taken) return post(say.taken(email));
      const code = String(randomInt(1_000_000)).padStart(6, "0");
      const now = new Date();
      await q.delete(t.verifications).where(eq(t.verifications.identifier, name(why, email)));
      await q.insert(t.verifications).values({ id: randomUUID(), identifier: name(why, email), value: seal(why, email, code), expiresAt: new Date(+now + LIFE), createdAt: now, updatedAt: now });
      await post(why === "erase" && taken ? say.erase(email, code) : say.code(email, code));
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
