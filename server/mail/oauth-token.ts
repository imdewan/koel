import { createHash } from "node:crypto";
import type { Credentials } from "../../shared/types.ts";
import { MailError, passing } from "./errors.ts";

type OAuth = Extract<Credentials, { type: "oauth" }>;

export type OAuthClient = { id: string; secret?: string };
export type OAuthClients = { google?: OAuthClient & { /** Google has reviewed this app for Gmail, so nobody meets its warning. */ verified?: boolean }; microsoft?: OAuthClient };

export const OAUTH = {
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    scope: "openid email profile https://mail.google.com/",
    also: "",
    extra: { access_type: "offline", prompt: "consent" } as Record<string, string>,
  },
  microsoft: {
    authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scope: "openid email profile offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send",
    /** Asked for at the same time, but it needs a token of its own. Only used for the person's picture. */
    also: "https://graph.microsoft.com/User.Read",
    extra: { prompt: "select_account" } as Record<string, string>,
  },
};

let clients: OAuthClients = {};
export function setOAuthClients(value: OAuthClients): void {
  clients = value;
}
export const oauthClients = (): OAuthClients => clients;

type Token = { access: string; expires: number; refresh: string };
const cache = new Map<string, Token>();
const pending = new Map<string, Promise<Token>>();
const keyOf = (refresh: string) => createHash("sha256").update(refresh).digest("base64url");

export async function exchange(provider: "google" | "microsoft", params: Record<string, string>): Promise<Record<string, unknown>> {
  const client = clients[provider];
  if (!client) throw new MailError("auth", `Sign in with ${provider === "google" ? "Google" : "Microsoft"} is not set up on this server.`);
  const body = new URLSearchParams({ client_id: client.id, ...(client.secret ? { client_secret: client.secret } : {}), ...params });
  const name = provider === "google" ? "Google" : "Microsoft";
  const res = await fetch(OAUTH[provider].token, { method: "POST", body, signal: AbortSignal.timeout(12_000) }).catch(() => null);
  // Their bad moment says nothing about this sign-in.
  if (!res || res.status === 429 || res.status >= 500) throw passing(new MailError("connect", `${name}'s sign-in did not answer.`));
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new MailError("auth", `${name} ended this sign-in. Connect the account again.`);
  return json;
}

export async function accessTokenFor(auth: OAuth): Promise<string> {
  // A sign-in belongs to the app it was made with. Google and Microsoft would only say "invalid".
  if (auth.client && clients[auth.provider] && auth.client !== clients[auth.provider]!.id) throw new MailError("auth", "This account was connected in another copy of Koel. Connect it again here.");
  const key = keyOf(auth.refresh);
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now() + 60_000) return hit.access;
  let job = pending.get(key);
  if (!job) {
    job = (async () => {
      const json = await renew(auth);
      const token = {
        access: String(json.access_token),
        expires: Date.now() + Number(json.expires_in ?? 3600) * 1000,
        refresh: typeof json.refresh_token === "string" ? json.refresh_token : auth.refresh,
      };
      if (cache.size > 500) cache.clear();
      cache.set(key, token);
      return token;
    })().finally(() => pending.delete(key));
    pending.set(key, job);
  }
  return (await job).access;
}

/** Asks up to three times while their sign-in has a bad moment. After that it is told, and not tried again on top. */
async function renew(auth: OAuth): Promise<Record<string, unknown>> {
  for (let turn = 1; ; turn++) {
    try {
      return await exchange(auth.provider, { grant_type: "refresh_token", refresh_token: auth.refresh, scope: OAUTH[auth.provider].scope });
    } catch (err) {
      if (!(err instanceof MailError) || !err.passing) throw err;
      if (turn === 3) throw new MailError(err.code, err.message);
      await new Promise((done) => setTimeout(done, 200 * turn));
    }
  }
}

/** An access token can end early, after a changed password for one. Ask for a new one the next time. */
export const forgetToken = (auth: OAuth): void => void cache.delete(keyOf(auth.refresh));

/** Microsoft hands out a new refresh token each time. The app must keep the latest one. */
export function renewedRefresh(auth: Credentials): string | undefined {
  if (auth.type !== "oauth") return undefined;
  const token = cache.get(keyOf(auth.refresh));
  return token && token.refresh !== auth.refresh ? token.refresh : undefined;
}
