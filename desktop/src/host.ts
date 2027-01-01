import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import type { Hono } from "hono";
import type { Config, MailAccess } from "../../shared/types.ts";
import { createApp, notice } from "../../server/app.ts";
import { type Db, openSqlite } from "../../server/db/index.ts";
import { setAllowPrivate } from "../../server/mail/guard.ts";
import { type OAuthClients, oauthClients, setOAuthClients } from "../../server/mail/oauth-token.ts";

/**
 * The same server the website runs, inside the app. The window reaches it directly, without a network port.
 * A second, much smaller door on this computer's own address is there for agents and for sign-in pages.
 */
export type HostOptions = {
  dir: string;
  migrations: string;
  port: number;
  clients: OAuthClients;
  bridge: Config["bridge"];
  /** Whether this computer has any connection, as far as the system knows. */
  online: () => boolean;
  onSignIn: (result: unknown) => void;
  /** An agent asked to be let in. The app shows the question. */
  onConnect: (query: string, returnsTo: string) => void;
};

/** What the small door lets through. Everything else on it, the login included, does not exist. */
const DOOR = /^\/(mcp|openapi\.json|oauth\/[a-z]+|\.well-known\/[a-z0-9/-]+|api\/tools\/[a-z_]+)$/;
const SIGN_IN = /^\/api\/oauth\/callback\/(google|microsoft)$/;
const OFFLINE = () => Response.json({ error: "You seem to be offline.", code: "offline" }, { status: 503 });
const HERE = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

export class Host {
  #o: HostOptions;
  #db!: Db;
  #app!: Hono;
  #secret!: string;
  #door!: ServerType;
  #jar: Record<string, Record<string, string>> = {};
  #settings: { syncServer?: string; ai?: Config["ai"]; codes?: boolean } = {};
  port = 0;

  constructor(options: HostOptions) {
    this.#o = options;
  }

  #file = (name: string) => join(this.#o.dir, name);
  #load<T>(name: string, fallback: T): T {
    try {
      return JSON.parse(readFileSync(this.#file(name), "utf8")) as T;
    } catch {
      return fallback;
    }
  }
  #save(name: string, value: unknown): void {
    writeFileSync(this.#file(name), JSON.stringify(value), { mode: 0o600 });
  }

  async start(): Promise<void> {
    mkdirSync(this.#o.dir, { recursive: true, mode: 0o700 });
    if (!existsSync(this.#file("secret"))) writeFileSync(this.#file("secret"), randomBytes(32).toString("base64url"), { mode: 0o600 });
    this.#secret = readFileSync(this.#file("secret"), "utf8");
    this.#jar = this.#load("session.json", {});
    this.#settings = this.#load("server.json", {});
    // This is the person's own computer, so their own servers and Proton Bridge are fair to reach.
    setAllowPrivate(true);
    setOAuthClients(this.#o.clients);
    this.#db = await openSqlite(this.#file("mail.db"), this.#o.migrations);
    await this.#listen();
    this.#build();
  }

  async #listen(): Promise<void> {
    for (let i = 0; i < 12; i++) {
      // The usual port first, so agents set up once keep working.
      const port = i < 11 ? this.#o.port + i : 0;
      try {
        await new Promise<void>((resolve, reject) => {
          this.#door = serve({ fetch: (req) => this.#visit(req), port, hostname: "127.0.0.1" }, () => resolve());
          this.#door.once("error", reject);
        });
        this.port = (this.#door.address() as AddressInfo).port;
        this.#save("agents.json", { url: `http://127.0.0.1:${this.port}/mcp` });
        return;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE" || i === 11) throw err;
      }
    }
  }

  #build(): void {
    const url = `http://127.0.0.1:${this.port}`;
    const server = this.#settings.syncServer;
    this.#app = createApp({
      mode: "desktop", db: this.#db, secret: this.#secret, publicUrl: url, mcpUrl: `${server ?? url}/mcp`, onSignIn: this.#o.onSignIn,
      ...(server ? { syncServer: server, ai: this.#settings.ai || false, codes: !!this.#settings.codes } : { bridge: this.#o.bridge }),
    });
  }

  /** From the window. */
  async handle(req: Request): Promise<Response> {
    const { pathname, search } = new URL(req.url);
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
    const server = this.#settings.syncServer;
    const local = /^\/api\/(mail|oauth|config|ai\/own)(\/|$)/.test(pathname);
    const away = server && (!local || (pathname.startsWith("/api/mail/") && this.#belongsToServer(body)));
    const base = away ? server : "http://127.0.0.1";
    const cookies = Object.entries(this.#jar[away ? server : "local"] ?? {}).map(([k, v]) => `${k}=${v}`).join("; ");
    const init: RequestInit = {
      method: req.method, body, redirect: "manual",
      headers: { "x-koel": req.headers.get("x-koel") ?? "", "content-type": req.headers.get("content-type") ?? "application/json", ...(cookies ? { cookie: cookies } : {}) },
    };
    const mail = pathname.startsWith("/api/mail/");
    // Old connections still look alive, and would be waited for.
    if ((away || (mail && !this.#nearby(body))) && !this.#o.online()) return OFFLINE();
    let res: Response;
    try {
      res = away ? await fetch(base + pathname + search, init) : await this.#app.fetch(new Request(base + pathname + search, init));
      if (!away && mail && res.status >= 500 && /^(connect|timeout)$/.test(((await res.clone().json().catch(() => ({}))) as { code?: string }).code ?? "") && !this.#nearby(body) && (await this.#cutOff())) return OFFLINE();
    } catch {
      if (await this.#cutOff()) return OFFLINE();
      return Response.json({ error: `Could not reach ${new URL(base).host}. Check your connection.`, code: "connect" }, { status: 502 });
    }
    this.#keep(away ? server : "local", res);
    const headers = new Headers();
    for (const name of ["content-type", "content-disposition", "content-security-policy", "x-renewed-auth", "cache-control", "retry-after"]) {
      const value = res.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(res.body, { status: res.status, headers });
  }

  /** There is a network, such as a hotel's, but no way out of it. */
  async #cutOff(): Promise<boolean> {
    if (!this.#o.online()) return true;
    const { hostname } = new URL(this.#settings.syncServer ?? "https://koel.email");
    return lookup(hostname).then(() => false, () => true);
  }
  /** A mail server on this computer, such as Proton's Bridge, needs no connection to be reached. */
  #nearby(body: ArrayBuffer | undefined): boolean {
    try {
      return HERE.test((JSON.parse(new TextDecoder().decode(body)) as { access: MailAccess }).access.imap.host);
    } catch {
      return false;
    }
  }

  /** A Google or Microsoft sign-in made on the server can only be renewed there. */
  #belongsToServer(body: ArrayBuffer | undefined): boolean {
    try {
      const auth = (JSON.parse(new TextDecoder().decode(body)) as { access?: MailAccess }).access?.auth;
      return auth?.type === "oauth" && !!auth.client && auth.client !== oauthClients()[auth.provider]?.id;
    } catch {
      return false;
    }
  }

  /** The login cookie stays on this side. The page never sees it. */
  #keep(where: string, res: Response): void {
    const set = res.headers.getSetCookie();
    if (!set.length) return;
    const mine = (this.#jar[where] ??= {});
    for (const line of set) {
      const [pair, ...rest] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at).trim();
      const gone = rest.some((r) => /^\s*max-age=0\s*$/i.test(r)) || !pair.slice(at + 1);
      if (gone) delete mine[name];
      else mine[name] = pair.slice(at + 1);
    }
    this.#save("session.json", this.#jar);
  }

  /** From this computer's own address: agents, and browsers coming back from a sign-in. */
  async #visit(req: Request): Promise<Response> {
    const url = new URL(req.url);
    // A website can make a browser ask for 127.0.0.1 under its own name. The name gives it away.
    const from = req.headers.get("origin");
    if (!HERE.test(req.headers.get("host") ?? "") || (from && !HERE.test(from.replace(/^https?:\/\//, "")))) return new Response("Not allowed.", { status: 403 });
    const server = this.#settings.syncServer;
    if (!SIGN_IN.test(url.pathname) && (server || !DOOR.test(url.pathname))) return new Response("There is nothing at this address.", { status: 404 });
    const res = await this.#app.fetch(req);
    const next = res.headers.get("location");
    if (url.pathname === "/oauth/authorize" && next?.startsWith("/app#/connect?")) {
      this.#o.onConnect(next.slice("/app#/connect?".length), url.searchParams.get("redirect_uri") ?? "");
      return new Response(notice("Look at Koel", "It is asking you what this agent may do. You can close this page after you answer."), { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" } });
    }
    return res;
  }

  get syncServer(): string {
    return this.#settings.syncServer ?? "";
  }

  async setSyncServer(raw: string): Promise<{ ok: boolean; error?: string }> {
    if (!raw) {
      this.#settings = {};
    } else {
      let url: URL;
      let ai: Config["ai"] = false;
      let codes = false;
      try {
        url = new URL(/^https?:\/\//i.test(raw) ? raw : `${HERE.test(raw.split("/")[0]) ? "http" : "https"}://${raw}`);
      } catch {
        return { ok: false, error: "That is not a web address." };
      }
      if (url.protocol !== "https:" && !HERE.test(url.host)) return { ok: false, error: "The address has to start with https." };
      try {
        const res = await fetch(`${url.origin}/api/config`, { signal: AbortSignal.timeout(8000), redirect: "error" });
        const config = (await res.json()) as Partial<Config>;
        if (config.mode !== "web") return { ok: false, error: "There is no Koel server at that address." };
        ai = config.ai || false;
        codes = !!config.codes;
        if (!config.sync) return { ok: false, error: "That server has no database, so it cannot keep a login." };
      } catch {
        return { ok: false, error: "No Koel server answered at that address." };
      }
      this.#settings = { syncServer: url.origin, ai, codes };
    }
    this.#save("server.json", this.#settings);
    this.#build();
    return { ok: true };
  }

  stop(): void {
    rmSync(this.#file("agents.json"), { force: true });
    this.#door.close();
    // SQLite closes at once, although the shared database type lets others take their time.
    void this.#db.close().catch(() => {});
  }
}
