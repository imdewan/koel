import { randomBytes } from "node:crypto";
import type { Context } from "hono";
import { aesKey, openJson, sealJson, unwrapWith, wrapFor } from "../../shared/crypto.ts";
import type { AgentScope, Vault } from "../../shared/types.ts";
import { mergeVaults, normaliseVault } from "../../shared/vault.ts";
import { hash } from "../auth.ts";
import type { Db } from "../db.ts";
import type { AgentContext } from "./tools.ts";

/** Where the encrypted vault lives. Hosted: the database. Desktop: the synced server or the local file. */
export type VaultStore = {
  get(userId: string): Promise<{ version: number; data: string } | null>;
  put(userId: string, base: number, data: string): Promise<number | null>;
};

export type AgentDeps = { db: Db; vaults: VaultStore; publicUrl?: string };

export type AgentSession = { agentId: string; name: string; userId: string; scopes: AgentScope[]; context: AgentContext };

type Row = { agent_id: string; wrap: string; user_id: string; name: string; scopes: string; profiles: string; kind: string };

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
  const [row] = await deps.db.all<Row>(
    `select t.agent_id, t.wrap, t.kind, a.user_id, a.name, a.scopes, a.profiles
     from agent_tokens t join agents a on a.id = t.agent_id
     where t.hash = $1 and t.kind <> 'refresh' and (t.expires_at is null or t.expires_at > $2)`,
    [hash(token), Date.now()],
  );
  if (!row) return null;
  const stored = await deps.vaults.get(row.user_id);
  if (!stored) return null;
  const key = await aesKey(await unwrapWith(token, row.wrap));
  const vault = normaliseVault(await openJson<Vault>(key, stored.data));

  const saveVault = async (change: (v: Vault) => void) => {
    let current: { version: number; data: string } | null = stored;
    for (let i = 0; i < 5 && current; i++) {
      const next = normaliseVault(await openJson<Vault>(key, current.data));
      change(next);
      if (await deps.vaults.put(row.user_id, current.version, await sealJson(key, mergeVaults(next, next)))) return;
      current = await deps.vaults.get(row.user_id);
    }
    throw new Error("vault busy");
  };
  const scopes = cleanScopes(JSON.parse(row.scopes));
  return { agentId: row.agent_id, name: row.name, userId: row.user_id, scopes, context: { vault, scopes, profiles: JSON.parse(row.profiles), saveVault } };
}

/** The activity list says what kind of thing was done, never what the mail said. */
export async function log(deps: AgentDeps, s: AgentSession, tool: string, summary: string, ok: boolean): Promise<void> {
  const now = Date.now();
  await deps.db.run("insert into agent_events (id, user_id, agent_id, at, tool, summary, ok) values ($1, $2, $3, $4, $5, $6, $7)", [
    randomBytes(9).toString("base64url"), s.userId, s.agentId, now, tool, summary.slice(0, 200), ok ? 1 : 0,
  ]);
  await deps.db.run("update agents set last_used = $1 where id = $2", [now, s.agentId]);
}

const HOUR = 3600_000;
export const ACCESS_LIFE = 24 * HOUR;
const REFRESH_LIFE = 90 * 24 * HOUR;

export async function issueTokens(db: Db, agentId: string, vaultKey: Uint8Array<ArrayBuffer>): Promise<{ access: string; refresh: string }> {
  const access = `mga_${randomBytes(32).toString("base64url")}`;
  const refresh = `mgr_${randomBytes(32).toString("base64url")}`;
  const now = Date.now();
  await db.run("insert into agent_tokens (hash, agent_id, kind, wrap, expires_at) values ($1, $2, 'access', $3, $4)", [hash(access), agentId, await wrapFor(access, vaultKey), now + ACCESS_LIFE]);
  await db.run("insert into agent_tokens (hash, agent_id, kind, wrap, expires_at) values ($1, $2, 'refresh', $3, $4)", [hash(refresh), agentId, await wrapFor(refresh, vaultKey), now + REFRESH_LIFE]);
  return { access, refresh };
}
