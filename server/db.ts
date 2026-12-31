/** One small SQL surface over two databases: Postgres when hosted, SQLite on your own computer. */

export type Param = string | number | null;
export interface Db {
  all<T = Record<string, unknown>>(sql: string, params?: Param[]): Promise<T[]>;
  run(sql: string, params?: Param[]): Promise<number>;
  close(): Promise<void>;
}

const SCHEMA = [
  `create table if not exists users (
    id text primary key, email text not null unique, kdf text not null, auth_hash text not null, wrapped text not null,
    rec_hash text not null, rec_wrapped text not null, created_at bigint not null)`,
  `create table if not exists vaults (user_id text primary key, version bigint not null, data text not null, updated_at bigint not null)`,
  `create table if not exists sessions (hash text primary key, user_id text not null, created_at bigint not null, expires_at bigint not null)`,
  `create index if not exists sessions_user on sessions (user_id)`,
  `create table if not exists agents (
    id text primary key, user_id text not null, name text not null, scopes text not null, profiles text not null, via text not null,
    created_at bigint not null, last_used bigint)`,
  `create index if not exists agents_user on agents (user_id)`,
  `create table if not exists agent_tokens (hash text primary key, agent_id text not null, kind text not null, wrap text not null, expires_at bigint)`,
  `create index if not exists agent_tokens_agent on agent_tokens (agent_id)`,
  `create table if not exists agent_events (
    id text primary key, user_id text not null, agent_id text not null, at bigint not null, tool text not null, summary text not null, ok integer not null)`,
  `create index if not exists agent_events_user on agent_events (user_id, at)`,
  `create table if not exists oauth_clients (id text primary key, name text not null, redirects text not null, created_at bigint not null)`,
  `create table if not exists oauth_codes (hash text primary key, payload text not null, expires_at bigint not null)`,
  `create table if not exists uploads (id text not null, idx integer not null, user_id text not null, data text not null, created_at bigint not null, primary key (id, idx))`,
  `create table if not exists limits (key text primary key, count integer not null, reset_at bigint not null)`,
];

async function migrate(db: Db): Promise<Db> {
  for (const sql of SCHEMA) await db.run(sql);
  return db;
}

export async function openSqlite(path: string): Promise<Db> {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path);
  db.exec("pragma journal_mode = wal; pragma synchronous = normal; pragma secure_delete = on;");
  const prepare = (sql: string) => db.prepare(sql.replace(/\$(\d+)/g, "?$1"));
  return migrate({
    all: async <T>(sql: string, params: Param[] = []) => prepare(sql).all(...params) as T[],
    run: async (sql, params = []) => Number(prepare(sql).run(...params).changes),
    close: async () => db.close(),
  });
}

export async function openPostgres(url: string): Promise<Db> {
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, {
    max: 4,
    idle_timeout: 20,
    connect_timeout: 10,
    // Poolers such as PgBouncer and Neon's hand a different backend to each query.
    prepare: false,
    onnotice: () => {},
    types: { bigint: { to: 20, from: [20], parse: (v: string) => Number(v), serialize: (v: number) => String(v) } },
  });
  return migrate({
    all: async <T>(text: string, params: Param[] = []) => [...(await sql.unsafe(text, params))] as T[],
    run: async (text, params = []) => (await sql.unsafe(text, params)).count,
    close: () => sql.end({ timeout: 2 }),
  });
}

/** Count an attempt. Returns false once `max` have been made inside the window. */
export async function allow(db: Db, key: string, max: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const rows = await db.all<{ count: number }>(
    `insert into limits (key, count, reset_at) values ($1, 1, $2)
     on conflict (key) do update set
       count = case when limits.reset_at < $3 then 1 else limits.count + 1 end,
       reset_at = case when limits.reset_at < $3 then $2 else limits.reset_at end
     returning count`,
    [key, now + windowMs, now],
  );
  return Number(rows[0].count) <= max;
}

/** Clear out what has expired. Called now and then, not on a schedule, so it works on any host. */
export async function sweep(db: Db): Promise<void> {
  const now = Date.now();
  await db.run("delete from sessions where expires_at < $1", [now]);
  await db.run("delete from oauth_codes where expires_at < $1", [now]);
  await db.run("delete from agent_tokens where expires_at is not null and expires_at < $1", [now]);
  await db.run("delete from uploads where created_at < $1", [now - 2 * 3600_000]);
  await db.run("delete from limits where reset_at < $1", [now]);
  await db.run("delete from agent_events where at < $1", [now - 30 * 24 * 3600_000]);
}
