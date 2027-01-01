import { join } from "node:path";
import { and, eq, isNotNull, lt, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as pg from "./pg.ts";

/** One set of queries over two databases: Postgres when hosted, SQLite on your own computer. */
export type Tables = typeof pg;
export type Db = {
  kind: "pg" | "sqlite";
  q: PgDatabase<PgQueryResultHKT, Tables>;
  t: Tables;
  close(): Promise<void>;
};

const MIGRATIONS = "drizzle";

export async function openSqlite(path: string, migrations = MIGRATIONS): Promise<Db> {
  const [{ DatabaseSync }, { drizzle }, { migrate }, sqlite] = await Promise.all([
    import("node:sqlite"), import("drizzle-orm/sqlite-proxy"), import("drizzle-orm/sqlite-proxy/migrator"), import("./sqlite.ts"),
  ]);
  const file = new DatabaseSync(path);
  file.exec("pragma journal_mode = wal; pragma synchronous = normal; pragma secure_delete = on;");
  const prepared = new Map<string, ReturnType<typeof file.prepare>>();
  const prepare = (text: string) => {
    let s = prepared.get(text);
    if (!s) {
      if (prepared.size > 200) prepared.clear();
      s = file.prepare(text);
      s.setReturnArrays(true);
      prepared.set(text, s);
    }
    return s;
  };
  const q = drizzle(async (text, params, method) => {
    if (method === "run") return prepare(text).run(...params), { rows: [] };
    if (method === "get") return { rows: prepare(text).get(...params) as unknown as unknown[] };
    return { rows: prepare(text).all(...params) };
  }, { schema: sqlite });
  await migrate(q, async (steps) => {
    if (!steps.length) return;
    file.exec("begin");
    try {
      for (const step of steps) file.exec(step);
      file.exec("commit");
    } catch (err) {
      file.exec("rollback");
      throw err;
    }
  }, { migrationsFolder: join(migrations, "sqlite") });
  // Both sets of tables have the same names and hold the same values, so the Postgres types speak for both.
  return { kind: "sqlite", q: q as unknown as Db["q"], t: sqlite as unknown as Tables, close: async () => file.close() };
}

/** `migrations: null` leaves the tables alone: on Vercel they are brought up to date once, when a version is built. */
export async function openPostgres(url: string, migrations: string | null = MIGRATIONS): Promise<Db> {
  const [{ default: postgres }, { drizzle }, { migrate }] = await Promise.all([import("postgres"), import("drizzle-orm/postgres-js"), import("drizzle-orm/postgres-js/migrator")]);
  const address = new URL(url);
  // Neon's copied address carries this. The driver would pass it on as a server setting, which a pooler turns away.
  address.searchParams.delete("channel_binding");
  // Poolers hand a different backend to each query, so nothing is prepared ahead.
  const client = postgres(address.href, { max: 4, idle_timeout: 20, connect_timeout: 10, prepare: false, onnotice: () => {} });
  const q = drizzle(client, { schema: pg });
  // Two servers starting on the same database take turns. The lock ends with its transaction, which also works behind a pooler.
  if (migrations) await client.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${4180519420})`;
    await migrate(q, { migrationsFolder: join(migrations, "pg") });
  });
  return { kind: "pg", q: q as unknown as Db["q"], t: pg, close: () => client.end({ timeout: 2 }) };
}

/** Count an attempt. Returns false once `max` have been made inside the window. */
export async function allow({ q, t }: Db, key: string, max: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const { count, resetAt } = t.limits;
  const [row] = await q.insert(t.limits).values({ key, count: 1, resetAt: now + windowMs })
    .onConflictDoUpdate({
      target: t.limits.key,
      set: { count: sql`case when ${resetAt} < ${now} then 1 else ${count} + 1 end`, resetAt: sql`case when ${resetAt} < ${now} then ${now + windowMs} else ${resetAt} end` },
    })
    .returning({ count });
  return row.count <= max;
}

/** Add to a sum that starts over after a while. Less than zero gives back. */
export async function spend({ q, t }: Db, key: string, amount: number, windowMs: number): Promise<{ count: number; resetAt: number }> {
  const now = Date.now();
  const n = Math.round(amount);
  const { count, resetAt } = t.limits;
  const [row] = await q.insert(t.limits).values({ key, count: Math.max(0, n), resetAt: now + windowMs })
    .onConflictDoUpdate({
      target: t.limits.key,
      set: {
        count: sql`case when ${resetAt} < ${now} then ${Math.max(0, n)} when ${count} + ${n} < 0 then 0 else ${count} + ${n} end`,
        resetAt: sql`case when ${resetAt} < ${now} then ${now + windowMs} else ${resetAt} end`,
      },
    })
    .returning({ count, resetAt });
  return row;
}
export async function tally({ q, t }: Db, key: string): Promise<{ count: number; resetAt: number } | null> {
  const [row] = await q.select({ count: t.limits.count, resetAt: t.limits.resetAt }).from(t.limits).where(eq(t.limits.key, key));
  return row && row.resetAt > Date.now() ? row : null;
}

/** Clear out what has expired. Called now and then, not on a schedule, so it works on any host. */
export async function sweep({ q, t }: Db): Promise<void> {
  const now = Date.now();
  await q.delete(t.sessions).where(lt(t.sessions.expiresAt, new Date(now)));
  await q.delete(t.verifications).where(lt(t.verifications.expiresAt, new Date(now)));
  await q.delete(t.oauthCodes).where(lt(t.oauthCodes.expiresAt, now));
  await q.delete(t.agentTokens).where(and(isNotNull(t.agentTokens.expiresAt), lt(t.agentTokens.expiresAt, now)));
  await q.delete(t.uploads).where(lt(t.uploads.createdAt, now - 2 * 3600_000));
  await q.delete(t.sends).where(lt(t.sends.at, now - 60 * 24 * 3600_000));
  await q.delete(t.limits).where(lt(t.limits.resetAt, now));
  await q.delete(t.agentEvents).where(lt(t.agentEvents.at, now - 30 * 24 * 3600_000));
}

/** Where someone's vault stands now. Somebody who has version `since` already is not sent it again, and neither is this server. */
export async function getVault({ q, t }: Db, userId: string, since = 0): Promise<{ version: number; data: string } | null> {
  const { version, data } = t.vaults;
  const [row] = await q.select({ version, data: sql<string>`case when ${version} = ${since} then '' else ${data} end` }).from(t.vaults).where(eq(t.vaults.userId, userId));
  return row ?? null;
}

/** Save only if nobody else saved first. The caller merges and tries again on a clash. */
export async function putVault({ q, t }: Db, userId: string, base: number, data: string): Promise<number | null> {
  const [row] = await q.update(t.vaults).set({ version: base + 1, data, updatedAt: Date.now() })
    .where(and(eq(t.vaults.userId, userId), eq(t.vaults.version, base))).returning({ version: t.vaults.version });
  return row?.version ?? null;
}
