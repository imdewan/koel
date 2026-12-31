import { randomBytes } from "node:crypto";
import { type Context, Hono } from "hono";
import { unwrapWith } from "../../shared/crypto.ts";
import { clientIp, hash, sessionUser } from "../auth.ts";
import { allow } from "../db.ts";
import { body } from "../http.ts";
import { pinnedFetch } from "../pinned.ts";
import { ACCESS_LIFE, type AgentDeps, cleanScopes, issueTokens, SCOPES } from "./access.ts";
import { origin } from "./mcp.ts";

type Client = { id: string; name: string; redirects: string[]; verified?: string };

const isRedirect = (raw: unknown): raw is string => {
  try {
    const url = new URL(String(raw));
    if (url.hash) return false;
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    // Native agents register their own scheme. Anything a browser would run as code is refused.
    return url.protocol === "https:" || (url.protocol === "http:" && loopback) || (/^[a-z][a-z0-9+.-]*:$/.test(url.protocol) && !/^(http|javascript|data|file|blob|vbscript|about|ftp|ws|wss):$/.test(url.protocol));
  } catch {
    return false;
  }
};

/** Loopback ports change every time a command-line agent starts, so the port is not compared. */
const matches = (registered: string, asked: string): boolean => {
  if (registered === asked) return true;
  const a = new URL(registered);
  const b = new URL(asked);
  const loop = (u: URL) => u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  return loop(a) && loop(b) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
};

const cleanName = (v: unknown) => String(v ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 60);

async function findClient(deps: AgentDeps, id: string): Promise<Client | null> {
  if (/^https:\/\/[^/]+\/.+/.test(id)) {
    // Client ID Metadata Document: the id is a page describing the agent, so its domain vouches for it.
    const res = await pinnedFetch(id, { headers: { accept: "application/json" }, maxBytes: 32 * 1024 }).catch(() => null);
    if (!res || res.status !== 200) return null;
    try {
      const doc = JSON.parse(res.body);
      if (doc.client_id !== id || !Array.isArray(doc.redirect_uris)) return null;
      return { id, name: cleanName(doc.client_name) || new URL(id).hostname, redirects: doc.redirect_uris.filter(isRedirect), verified: new URL(id).hostname };
    } catch {
      return null;
    }
  }
  const [row] = await deps.db.all<{ id: string; name: string; redirects: string }>("select id, name, redirects from oauth_clients where id = $1", [id]);
  return row ? { id: row.id, name: row.name, redirects: JSON.parse(row.redirects) } : null;
}

export function oauthRoutes(deps: AgentDeps): Hono {
  const app = new Hono();
  const base = (c: Context) => origin(c, deps.publicUrl);
  const fail = (c: Context, error: string, description: string, status: 400 | 401 | 429 = 400) => c.json({ error, error_description: description }, status);

  for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
    app.get(path, (c) =>
      c.json({ resource: `${base(c)}/mcp`, authorization_servers: [base(c)], scopes_supported: SCOPES, bearer_methods_supported: ["header"], resource_name: "Magpie" }),
    );
  }
  app.get("/.well-known/oauth-authorization-server", (c) =>
    c.json({
      issuer: base(c),
      authorization_endpoint: `${base(c)}/oauth/authorize`,
      token_endpoint: `${base(c)}/oauth/token`,
      registration_endpoint: `${base(c)}/oauth/register`,
      revocation_endpoint: `${base(c)}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: SCOPES,
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    }),
  );

  app.post("/oauth/register", async (c) => {
    if (!(await allow(deps.db, `client:${clientIp(c)}`, 30, 3600_000))) return fail(c, "invalid_client_metadata", "Too many registrations. Try again later.", 429);
    const b = await body(c);
    const redirects = Array.isArray(b.redirect_uris) ? b.redirect_uris.slice(0, 10).map(String) : [];
    if (!redirects.length || !redirects.every(isRedirect)) return fail(c, "invalid_redirect_uri", "Redirect addresses must use https, a loopback address or an app's own scheme.");
    const id = `mgc_${randomBytes(16).toString("base64url")}`;
    const name = cleanName(b.client_name) || "An agent";
    await deps.db.run("insert into oauth_clients (id, name, redirects, created_at) values ($1, $2, $3, $4)", [id, name, JSON.stringify(redirects), Date.now()]);
    return c.json({ client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: redirects, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }, 201);
  });

  /** The approval page is part of the app, because only the app can unlock the vault. */
  app.get("/oauth/authorize", async (c) => {
    const q = c.req.query() as Record<string, string>;
    const client = await findClient(deps, q.client_id ?? "");
    if (!client) return c.text("Magpie does not know this agent. Remove the connection in the agent and add it again.", 400);
    if (!isRedirect(q.redirect_uri) || !client.redirects.some((r) => matches(r, q.redirect_uri))) return c.text("This agent asked to return to an address it did not register, so the request was stopped.", 400);
    const back = (error: string) => {
      const url = new URL(q.redirect_uri);
      url.searchParams.set("error", error);
      if (q.state) url.searchParams.set("state", q.state);
      url.searchParams.set("iss", base(c));
      return c.redirect(url.toString());
    };
    if (q.response_type !== "code") return back("unsupported_response_type");
    if (!q.code_challenge || q.code_challenge_method !== "S256") return back("invalid_request");
    if (q.resource && q.resource.replace(/\/$/, "") !== `${base(c)}/mcp` && q.resource.replace(/\/$/, "") !== base(c)) return back("invalid_target");
    const go = new URLSearchParams({ client_id: client.id, redirect_uri: q.redirect_uri, code_challenge: q.code_challenge, scope: q.scope ?? "", state: q.state ?? "" });
    return c.redirect(`/#/connect?${go}`);
  });

  app.get("/api/agents/client", async (c) => {
    if (!(await sessionUser(c, deps.db))) return c.json({ error: "Sign in first." }, 401);
    const client = await findClient(deps, c.req.query("id") ?? "");
    const redirect = c.req.query("redirect_uri") ?? "";
    if (!client || !isRedirect(redirect) || !client.redirects.some((r) => matches(r, redirect))) return c.json({ error: "Magpie does not know this agent." }, 404);
    const url = new URL(redirect);
    return c.json({ name: client.name, verified: client.verified, returnsTo: url.host || url.protocol });
  });

  /** Called by the app after the person approves. The code itself wraps the vault key until it is redeemed. */
  app.post("/api/agents/approve", async (c) => {
    const userId = await sessionUser(c, deps.db);
    if (!userId) return c.json({ error: "Sign in first." }, 401);
    const b = await body(c);
    const client = await findClient(deps, String(b.clientId));
    if (!client || !isRedirect(b.redirectUri) || !client.redirects.some((r) => matches(r, b.redirectUri))) return c.json({ error: "Magpie does not know this agent." }, 400);
    if (typeof b.codeHash !== "string" || typeof b.wrap !== "string" || typeof b.challenge !== "string") return c.json({ error: "Something was missing. Try again." }, 400);
    const payload = {
      userId, clientId: client.id, name: cleanName(b.name) || client.name, redirectUri: b.redirectUri, challenge: b.challenge, wrap: b.wrap,
      scopes: cleanScopes(b.scopes), profiles: Array.isArray(b.profiles) ? b.profiles.map(String).slice(0, 50) : [],
    };
    await deps.db.run("insert into oauth_codes (hash, payload, expires_at) values ($1, $2, $3)", [b.codeHash, JSON.stringify(payload), Date.now() + 300_000]);
    return c.json({ iss: base(c) });
  });

  app.post("/oauth/token", async (c) => {
    c.header("Cache-Control", "no-store");
    if (!(await allow(deps.db, `token:${clientIp(c)}`, 120, 600_000))) return fail(c, "invalid_request", "Too many requests. Try again shortly.", 429);
    const form = Object.fromEntries(new URLSearchParams(await c.req.text()));
    if (form.grant_type === "authorization_code") {
      const key = hash(form.code ?? "");
      const [row] = await deps.db.all<{ payload: string }>("delete from oauth_codes where hash = $1 and expires_at > $2 returning payload", [key, Date.now()]);
      if (!row) return fail(c, "invalid_grant", "That code was already used or has expired.");
      const p = JSON.parse(row.payload);
      if (form.client_id !== p.clientId || form.redirect_uri !== p.redirectUri || hash(form.code_verifier ?? "") !== p.challenge) return fail(c, "invalid_grant", "That code belongs to a different request.");
      const vaultKey = await unwrapWith(form.code, p.wrap);
      const agentId = randomBytes(9).toString("base64url");
      await deps.db.run("insert into agents (id, user_id, name, scopes, profiles, via, created_at) values ($1, $2, $3, $4, $5, 'oauth', $6)", [agentId, p.userId, p.name, JSON.stringify(p.scopes), JSON.stringify(p.profiles), Date.now()]);
      const t = await issueTokens(deps.db, agentId, vaultKey);
      return c.json({ access_token: t.access, token_type: "Bearer", expires_in: ACCESS_LIFE / 1000, refresh_token: t.refresh, scope: p.scopes.join(" ") });
    }
    if (form.grant_type === "refresh_token") {
      const key = hash(form.refresh_token ?? "");
      const [row] = await deps.db.all<{ agent_id: string; wrap: string; scopes: string }>(
        "select t.agent_id, t.wrap, a.scopes from agent_tokens t join agents a on a.id = t.agent_id where t.hash = $1 and t.kind = 'refresh' and t.expires_at > $2",
        [key, Date.now()],
      );
      if (!row) return fail(c, "invalid_grant", "This connection has ended. Connect to Magpie again.");
      const vaultKey = await unwrapWith(form.refresh_token, row.wrap);
      const t = await issueTokens(deps.db, row.agent_id, vaultKey);
      // A short overlap, so a reply lost on the way does not cut the agent off.
      await deps.db.run("update agent_tokens set expires_at = $1 where hash = $2 and expires_at > $1", [Date.now() + 120_000, key]);
      return c.json({ access_token: t.access, token_type: "Bearer", expires_in: ACCESS_LIFE / 1000, refresh_token: t.refresh, scope: JSON.parse(row.scopes).join(" ") });
    }
    return fail(c, "unsupported_grant_type", "Use authorization_code or refresh_token.");
  });

  app.post("/oauth/revoke", async (c) => {
    const form = Object.fromEntries(new URLSearchParams(await c.req.text()));
    const [row] = await deps.db.all<{ agent_id: string }>("select agent_id from agent_tokens where hash = $1", [hash(form.token ?? "")]);
    if (row) {
      await deps.db.run("delete from agent_tokens where agent_id = $1", [row.agent_id]);
      await deps.db.run("delete from agents where id = $1", [row.agent_id]);
    }
    return c.body(null, 200);
  });

  return app;
}
