import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull, ne, or } from "drizzle-orm";
import type { Context } from "hono";
import { aesKey, openJson, sealJson, unwrapWith, wrapFor } from "../../shared/crypto.ts";
import type { AgentScope, Vault } from "../../shared/types.ts";
import { mergeVaults, normaliseVault } from "../../shared/vault.ts";
import type { Db } from "../db/index.ts";
import { hash } from "../http.ts";
import type { Notices } from "../letters.ts";
import type { Login } from "../login.ts";
import type { AgentContext } from "./tools.ts";

/** Where the encrypted vault lives. Hosted: the database. Desktop: the synced server or the local file. */
export type VaultStore = {
  get(userId: string): Promise<{ version: number; data: string } | null>;
  put(userId: string, base: number, data: string): Promise<number | null>;
};

export type AgentDeps = { db: Db; login: Login; vaults: VaultStore; publicUrl?: string; tell?: Notices | null };

export type AgentSession = { agentId: string; name: string; userId: string; scopes: AgentScope[]; context: AgentContext };

export const SCOPES: AgentScope[] = ["read", "organize", "draft", "send"];
export const cleanScopes = (value: unknown): AgentScope[] => {
  const asked = Array.isArray(value) ? value : String(value ?? "").split(/\s+/);
  return SCOPES.filter((s) => s === "read" || asked.includes(s));
};

/**
 * An agent key is the only thing that can open its own copy of the vault key. The database holds a
 * hash of the key and the wrapped copy, so reading the database gives away neither.
 */
export async function authenticate(c: Context, deps: AgentDeps): Promise<AgentSession | null> {
  const token = /^Bearer\s+(\S{20,200})$/i.exec(c.req.header("authorization") ?? "")?.[1];
  if (!token) return null;
  const { q, t: { agents, agentTokens: tokens } } = deps.db;
  const [row] = await q.select({ agentId: agents.id, userId: agents.userId, name: agents.name, scopes: agents.scopes, profiles: agents.profiles, wrap: tokens.wrap })
    .from(tokens).innerJoin(agents, eq(agents.id, tokens.agentId))
    .where(and(eq(tokens.hash, hash(token)), ne(tokens.kind, "refresh"), or(isNull(tokens.expiresAt), gt(tokens.expiresAt, Date.now()))));
  if (!row) return null;
  const stored = await deps.vaults.get(row.userId);
  if (!stored) return null;
  const key = await aesKey(await unwrapWith(token, row.wrap));
  const vault = normaliseVault(await openJson<Vault>(key, stored.data));

  const saveVault = async (change: (v: Vault) => void) => {
    let current: { version: number; data: string } | null = stored;
    for (let i = 0; i < 5 && current; i++) {
      const next = normaliseVault(await openJson<Vault>(key, current.data));
      change(next);
      if (await deps.vaults.put(row.userId, current.version, await sealJson(key, mergeVaults(next, next)))) return;
      current = await deps.vaults.get(row.userId);
    }
    throw new Error("vault busy");
  };
  const scopes = cleanScopes(JSON.parse(row.scopes));
  return { agentId: row.agentId, name: row.name, userId: row.userId, scopes, context: { vault, scopes, profiles: JSON.parse(row.profiles), saveVault } };
}

/** The activity list says what kind of thing was done, never what the mail said. */
export async function log(deps: AgentDeps, s: AgentSession, tool: string, summary: string, ok: boolean): Promise<void> {
  const now = Date.now();
  const { q, t } = deps.db;
  await q.insert(t.agentEvents).values({ id: randomBytes(9).toString("base64url"), userId: s.userId, agentId: s.agentId, at: now, tool, summary: summary.slice(0, 200), ok: ok ? 1 : 0 });
  await q.update(t.agents).set({ lastUsed: now }).where(eq(t.agents.id, s.agentId));
}

const HOUR = 3600_000;
export const ACCESS_LIFE = 24 * HOUR;
const REFRESH_LIFE = 90 * 24 * HOUR;

export async function issueTokens(db: Db, agentId: string, vaultKey: Uint8Array<ArrayBuffer>): Promise<{ access: string; refresh: string }> {
  const access = `mga_${randomBytes(32).toString("base64url")}`;
  const refresh = `mgr_${randomBytes(32).toString("base64url")}`;
  const now = Date.now();
  await db.q.insert(db.t.agentTokens).values([
    { hash: hash(access), agentId, kind: "access", wrap: await wrapFor(access, vaultKey), expiresAt: now + ACCESS_LIFE },
    { hash: hash(refresh), agentId, kind: "refresh", wrap: await wrapFor(refresh, vaultKey), expiresAt: now + REFRESH_LIFE },
  ]);
  return { access, refresh };
}
