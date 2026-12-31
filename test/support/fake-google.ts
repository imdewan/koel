/**
 * A stand-in for Google's sign-in, for trying it by hand without a registered app:
 * `GOOGLE_CLIENT_ID=test GOOGLE_CLIENT_SECRET=test node --import ./test/support/fake-google.ts server/node.ts`.
 * The `code` that comes back names the account, as in `code=ana@example.com`.
 */
const real = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith("https://oauth2.googleapis.com/token")) return real(input as string, init);
  const email = new URLSearchParams(String(init?.body)).get("code") ?? "";
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return Response.json({ access_token: "a", expires_in: 3600, token_type: "Bearer", scope: "openid email profile", id_token: `${part({ alg: "RS256" })}.${part({ iss: "https://accounts.google.com", aud: "test", sub: email, email, email_verified: true, iat: now, exp: now + 3600 })}.eA` });
}) as typeof fetch;
