import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** The tables on SQLite, for your own computer. Keep them the same as `pg.ts`, which explains them. */

const ms = (name: string) => integer(name, { mode: "number" });
const date = (name: string) => integer(name, { mode: "timestamp_ms" });

/* Sign-in. Better Auth reads and writes these four. */

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull(),
  image: text("image"),
  createdAt: date("created_at").notNull(),
  updatedAt: date("updated_at").notNull(),
});
const owner = () => text("user_id").notNull().references(() => users.id, { onDelete: "cascade" });

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: owner(),
  token: text("token").notNull().unique(),
  expiresAt: date("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: date("created_at").notNull(),
  updatedAt: date("updated_at").notNull(),
}, (t) => [index("sessions_user").on(t.userId)]);

/** One row for each way in: the master password (`credential`), and Google if it is turned on. */
export const logins = sqliteTable("logins", {
  id: text("id").primaryKey(),
  userId: owner(),
  providerId: text("provider_id").notNull(),
  accountId: text("account_id").notNull(),
  password: text("password"),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: date("access_token_expires_at"),
  refreshTokenExpiresAt: date("refresh_token_expires_at"),
  scope: text("scope"),
  createdAt: date("created_at").notNull(),
  updatedAt: date("updated_at").notNull(),
}, (t) => [index("logins_user").on(t.userId), index("logins_account").on(t.providerId, t.accountId)]);

export const verifications = sqliteTable("verifications", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: date("expires_at").notNull(),
  createdAt: date("created_at").notNull(),
  updatedAt: date("updated_at").notNull(),
}, (t) => [index("verifications_identifier").on(t.identifier)]);

/** The encrypted vault, and its key wrapped twice: by the master password and by the recovery key. */
export const vaults = sqliteTable("vaults", {
  userId: owner().primaryKey(),
  version: ms("version").notNull(),
  data: text("data").notNull(),
  kdf: text("kdf").notNull(),
  wrapped: text("wrapped").notNull(),
  recoveryHash: text("recovery_hash").notNull(),
  recoveryWrapped: text("recovery_wrapped").notNull(),
  updatedAt: ms("updated_at").notNull(),
});

/** Passkeys: the public half, and a copy of the vault key that only the passkey itself can open. */
export const passkeys = sqliteTable("passkeys", {
  id: text("id").primaryKey(),
  userId: owner(),
  name: text("name").notNull(),
  publicKey: text("public_key").notNull(),
  counter: ms("counter").notNull(),
  transports: text("transports").notNull(),
  wrapped: text("wrapped").notNull(),
  createdAt: ms("created_at").notNull(),
  lastUsed: ms("last_used"),
}, (t) => [index("passkeys_user").on(t.userId)]);

/* Agents */

export const agents = sqliteTable("agents", {
  id: text("id").primaryKey(),
  userId: owner(),
  name: text("name").notNull(),
  scopes: text("scopes").notNull(),
  profiles: text("profiles").notNull(),
  via: text("via").notNull(),
  createdAt: ms("created_at").notNull(),
  lastUsed: ms("last_used"),
}, (t) => [index("agents_user").on(t.userId)]);

export const agentTokens = sqliteTable("agent_tokens", {
  hash: text("hash").primaryKey(),
  agentId: text("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  wrap: text("wrap").notNull(),
  expiresAt: ms("expires_at"),
}, (t) => [index("agent_tokens_agent").on(t.agentId)]);

/** Kept after an agent is removed, so the activity list stays true. */
export const agentEvents = sqliteTable("agent_events", {
  id: text("id").primaryKey(),
  userId: owner(),
  agentId: text("agent_id").notNull(),
  at: ms("at").notNull(),
  tool: text("tool").notNull(),
  summary: text("summary").notNull(),
  ok: integer("ok").notNull(),
}, (t) => [index("agent_events_user").on(t.userId, t.at)]);

export const oauthClients = sqliteTable("oauth_clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  redirects: text("redirects").notNull(),
  createdAt: ms("created_at").notNull(),
});

export const oauthCodes = sqliteTable("oauth_codes", {
  hash: text("hash").primaryKey(),
  payload: text("payload").notNull(),
  expiresAt: ms("expires_at").notNull(),
});

/* Passing through */

/** Pieces of large attachments, encrypted in the browser, for the minute between uploading and sending. */
export const uploads = sqliteTable("uploads", {
  id: text("id").notNull(),
  idx: integer("idx").notNull(),
  userId: text("user_id").notNull(),
  data: text("data").notNull(),
  createdAt: ms("created_at").notNull(),
}, (t) => [primaryKey({ columns: [t.id, t.idx] })]);

/** Which messages have gone out, so that asking twice never sends twice. The id is a hash: nothing here says who wrote to whom. */
export const sends = sqliteTable("sends", {
  id: text("id").primaryKey(),
  done: integer("done").notNull(),
  at: ms("at").notNull(),
});

export const limits = sqliteTable("limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetAt: ms("reset_at").notNull(),
});
