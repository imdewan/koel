import type { OAuthClients } from "./mail/oauth-token.ts";

export function envOAuthClients(env: Record<string, string | undefined> = process.env): OAuthClients {
  const out: OAuthClients = {};
  if (env.GOOGLE_CLIENT_ID) out.google = { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET, verified: env.GOOGLE_VERIFIED === "1" };
  if (env.MICROSOFT_CLIENT_ID) out.microsoft = { id: env.MICROSOFT_CLIENT_ID, secret: env.MICROSOFT_CLIENT_SECRET };
  return out;
}

/**
 * Email bodies render in a sandboxed frame that inherits this policy, so a script that survived
 * cleaning still could not run, and nothing in a message can reach any address but image hosts.
 */
export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": [
    "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'", "img-src 'self' https: data: blob:",
    "media-src 'self' blob:", "font-src 'self' data:", "connect-src 'self'", "frame-src 'self' blob:", "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), publickey-credentials-create=(self), publickey-credentials-get=(self)",
  "Strict-Transport-Security": "max-age=63072000",
};
