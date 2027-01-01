import { type BetterAuthPlugin, betterAuth } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import type { Db } from "./db/index.ts";
import { origin } from "./http.ts";

/**
 * Sign-in, run by Better Auth: users, ways in, sessions and cookies.
 *
 * What it calls the password is not the master password. The app turns the master password into two
 * keys and only one of them, good for nothing but proving who you are, is ever sent here. The other
 * opens the vault, and stays on the device. So Google can say who you are, but not open your mail.
 */
export type LoginOptions = { secret: string; publicUrl?: string; google?: { id: string; secret?: string }; /** A Google account was added to this login. */ joined?(userId: string): Promise<void> | void };
type Ready = Omit<LoginOptions, "google"> & { google?: { id: string; secret: string } };

const DAY = 86_400;
const SESSION = "koel.session_token";
/** A note this server signed, saying whose browser this is. See `mailer`. */
const PASS = "koel.pass";
const PASS_LIFE = 15 * 60_000;

/** Starts a session for someone who proved themselves with the recovery key. Has no address, so only this server can call it. */
const recovery = () => ({
  id: "master-recovery",
  endpoints: {
    openSession: createAuthEndpoint.serverOnly({ method: "POST", metadata: { $Infer: { body: {} as { userId: string } } } }, async (ctx) => {
      const { internalAdapter } = ctx.context;
      const user = await internalAdapter.findUserById(ctx.body.userId);
      if (!user) throw new APIError("UNAUTHORIZED");
      await setSessionCookie(ctx, { session: await internalAdapter.createSession(user.id), user });
      return ctx.json({ ok: true });
    }),
  },
}) satisfies BetterAuthPlugin;

/** Nothing Google hands over is kept, apart from which Google account it was. */
const forget = async <T extends object>(account: T) => ({
  data: { ...account, accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null },
});

const build = (db: Db, base: string, o: Ready) => betterAuth({
  appName: "Koel",
  baseURL: base,
  basePath: "/api/auth",
  secret: o.secret,
  telemetry: { enabled: false },
  // What comes after the message can hold somebody's address, and that has no place in a log.
  logger: { level: "error", log: (_level, message) => console.error("sign-in:", String(message).split("\n")[0].slice(0, 200)) },
  database: drizzleAdapter(db.q, {
    provider: db.kind, transaction: db.kind === "pg",
    schema: { user: db.t.users, session: db.t.sessions, account: db.t.logins, verification: db.t.verifications },
  }),
  emailAndPassword: { enabled: true, minPasswordLength: 20, maxPasswordLength: 100 },
  // Signing in asks Google for a name and an address, never for the mail access somebody gave Koel elsewhere.
  socialProviders: o.google
    ? { google: { clientId: o.google.id, clientSecret: o.google.secret, prompt: "select_account", includeGrantedScopes: false, mapProfileToUser: () => ({ name: "", image: undefined }) } }
    : {},
  // A Google account is only ever joined to a login by someone who is signed in to that login. Matching
  // by address alone would let a stranger who registered your address first share a login with you.
  account: { accountLinking: { enabled: true, disableImplicitLinking: true, allowDifferentEmails: true } },
  databaseHooks: { account: { create: { before: forget, after: async (a) => { if (a.providerId === "google") await o.joined?.(a.userId); } }, update: { before: forget } } },
  session: { expiresIn: 90 * DAY, updateAge: DAY },
  onAPIError: { errorURL: "/app?signin=google" },
  advanced: {
    cookiePrefix: "koel",
    useSecureCookies: base.startsWith("https:"),
    cookies: { session_token: { attributes: { sameSite: "strict" } } },
    ipAddress: { disableIpTracking: true },
  },
  plugins: [recovery()],
});
export type Auth = ReturnType<typeof build>;

export type Login = {
  google: boolean;
  auth(c: Context): Auth;
  /** Who is asking. Remembered for half a minute, so a burst of mail requests costs one lookup. */
  user(c: Context): Promise<string | null>;
  forget(userId: string): void;
  /**
   * The same for mail, where the answer may be a quarter of an hour old. An open Koel looks for mail all day, and asking
   * the database each time would never let it rest. Little depends on it: each of those requests brings the mailbox's own
   * login along. Everything that touches a login, a vault or an agent asks `user`.
   */
  mailer(c: Context): Promise<string | null>;
};

/** Pass on the cookies Better Auth sets. */
export function keepCookies(c: Context, headers: Headers | null | undefined): void {
  for (const value of headers?.getSetCookie() ?? []) c.header("Set-Cookie", value, { append: true });
}

export function createLogin(db: Db, { google, ...rest }: LoginOptions): Login {
  // Google needs both halves. With one missing the button would only lead to an error.
  const options: Ready = { ...rest, ...(google?.secret ? { google: { id: google.id, secret: google.secret } } : {}) };
  // One for each address this server answers to. A set public address makes that exactly one.
  const made = new Map<string, Auth>();
  const seen = new Map<string, { userId: string; until: number }>();
  const auth = (c: Context) => {
    const base = origin(c, options.publicUrl);
    let a = made.get(base);
    if (!a) {
      if (made.size > 20) made.clear();
      made.set(base, (a = build(db, base, options)));
    }
    return a;
  };
  // The note only fits the cookies it was given to, so it ends when somebody signs out.
  const sign = (cookies: string, userId: string, until: number) => createHmac("sha256", options.secret).update(JSON.stringify(["mail pass", cookies, userId, until])).digest("base64url");
  const split = (c: Context) => {
    const all = (c.req.header("cookie") ?? "").split(/;\s*/).filter(Boolean);
    return { pass: all.find((x) => x.startsWith(`${PASS}=`))?.slice(PASS.length + 1), rest: all.filter((x) => !x.startsWith(`${PASS}=`)).sort().join("; ") };
  };
  return {
    google: !!options.google,
    auth,
    async mailer(c) {
      const { pass, rest } = split(c);
      const [userId, until, mark] = (pass ?? "").split(".");
      if (mark && Number(until) > Date.now() && rest.includes(SESSION)) {
        const real = Buffer.from(sign(rest, userId, Number(until)));
        const given = Buffer.from(mark);
        if (real.length === given.length && timingSafeEqual(real, given)) return userId;
      }
      const user = await this.user(c);
      // A session that was renewed just now sets new cookies, which this note would not fit. The next request gets one.
      if (!user || !/^[\w-]+$/.test(user) || c.res.headers.has("set-cookie")) return user;
      const end = Date.now() + PASS_LIFE;
      c.header("Set-Cookie", `${PASS}=${user}.${end}.${sign(rest, user, end)}; Path=/api/mail; HttpOnly; SameSite=Strict; Max-Age=${PASS_LIFE / 1000}${origin(c, options.publicUrl).startsWith("https:") ? "; Secure" : ""}`, { append: true });
      return user;
    },
    async user(c) {
      // The whole header is what gets remembered. Picking one cookie out of it could pick another than Better Auth did.
      const token = split(c).rest;
      if (!token.includes(SESSION)) return null;
      const now = Date.now();
      const hit = seen.get(token);
      if (hit && hit.until > now) return hit.userId;
      const { headers, response } = await auth(c).api.getSession({ headers: c.req.raw.headers, returnHeaders: true });
      if (!response) return null;
      keepCookies(c, headers);
      if (seen.size > 5000) seen.clear();
      seen.set(token, { userId: response.user.id, until: now + 30_000 });
      return response.user.id;
    },
    forget(userId) {
      for (const [key, value] of seen) if (value.userId === userId) seen.delete(key);
    },
  };
}
