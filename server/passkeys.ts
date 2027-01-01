import { createHash, randomBytes, randomUUID } from "node:crypto";
import { type AuthenticationResponseJSON, generateAuthenticationOptions, generateRegistrationOptions, type RegistrationResponseJSON, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { and, eq, gt } from "drizzle-orm";
import type { Db } from "./db/index.ts";

/**
 * Passkeys. Each one signs its owner in, and carries its own locked copy of the vault key. What opens that copy is a
 * secret the authenticator works out for this site alone. The browser hands it to the app, and it is never sent here,
 * so a passkey gives the server no more than the master password does.
 */

const LIFE = 5 * 60_000;
export const MOST = 20;

/** What a question is for. An answer to one is no good for another. */
type Why = "add" | "sign-in" | "prove";
/** Where people see this server: passkeys belong to one site, and the browser checks it. */
export type Site = { id: string; origin: string };
export const siteOf = (origin: string): Site => ({ id: new URL(origin).hostname, origin });

/** The names of common passkey keepers, from the public list at passkeydeveloper/passkey-authenticator-aaguids. */
const KEEPERS: Record<string, string> = {
  "fbfc3007-154e-4ecc-8c0b-6e020557d7bd": "Apple Passwords", "dd4ec289-e01d-41c9-bb89-70fa845d4bf2": "Apple Passwords",
  "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4": "Google Password Manager", "adce0002-35bc-c60a-648b-0b25f1f05503": "Chrome on Mac",
  "08987058-cadc-4b81-b6e1-30de50dcbe96": "Windows Hello", "9ddd1817-af5a-4672-a2b9-3e3dd95000a9": "Windows Hello", "6028b017-b1d4-4c02-b4b3-afcdafc96bb2": "Windows Hello",
  "bada5566-a7aa-401f-bd96-45619a55120d": "1Password", "d548826e-79b4-db40-a3d8-11116f7e8349": "Bitwarden", "531126d6-e717-415c-9320-3d9aa6981239": "Dashlane",
  "50726f74-6f6e-5061-7373-50726f746f6e": "Proton Pass", "53414d53-554e-4700-0000-000000000000": "Samsung Pass", "fdb141b2-5d84-443e-8a35-4698c205a502": "KeePassXC",
  "b84e4048-15dc-4dd0-8640-f4f60813c8af": "NordPass", "f3809540-7f14-49c1-a8b3-8f813b225541": "Enpass",
};

export type Passkey = { id: string; name: string; wrapped: string; createdAt: number; lastUsed: number | null };

export function createPasskeys({ q, t }: Db) {
  const p = t.passkeys;
  const name = (why: Why, challenge: string) => `passkey:${why}:${createHash("sha256").update(challenge).digest("base64url")}`;

  const remember = async (why: Why, challenge: string, userId: string): Promise<void> => {
    const now = new Date();
    await q.insert(t.verifications).values({ id: randomUUID(), identifier: name(why, challenge), value: userId, expiresAt: new Date(+now + LIFE), createdAt: now, updatedAt: now });
  };
  /** A question can be answered once, in time, and by the one it was put to. */
  const take = async (why: Why, challenge: string, userId: string): Promise<boolean> =>
    (await q.delete(t.verifications).where(and(eq(t.verifications.identifier, name(why, challenge)), eq(t.verifications.value, userId), gt(t.verifications.expiresAt, new Date()))).returning({ id: t.verifications.id })).length === 1;

  const list = (userId: string): Promise<Passkey[]> => q.select({ id: p.id, name: p.name, wrapped: p.wrapped, createdAt: p.createdAt, lastUsed: p.lastUsed }).from(p).where(eq(p.userId, userId)).orderBy(p.createdAt);
  const routes = (text: string) => JSON.parse(text) as AuthenticatorTransport[];

  const check = async (why: Why, site: Site, response: unknown, userId: string) => {
    const r = response as AuthenticationResponseJSON;
    const [row] = typeof r?.id === "string" ? await q.select().from(p).where(eq(p.id, r.id)) : [];
    if (!row || (userId && row.userId !== userId)) return null;
    const done = await verifyAuthenticationResponse({
      response: r, expectedOrigin: site.origin, expectedRPID: site.id, requireUserVerification: true, expectedChallenge: (challenge) => take(why, challenge, userId),
      credential: { id: row.id, publicKey: new Uint8Array(Buffer.from(row.publicKey, "base64url")), counter: row.counter, transports: routes(row.transports) },
    }).catch(() => null);
    if (!done?.verified) return null;
    await q.update(p).set({ counter: done.authenticationInfo.newCounter, lastUsed: Date.now() }).where(eq(p.id, row.id));
    return row;
  };

  return {
    list,

    /** What the browser needs to make one. `email` is only shown by the browser, in its own window. */
    async toAdd(site: Site, userId: string, email: string) {
      const have = await q.select({ id: p.id, transports: p.transports }).from(p).where(eq(p.userId, userId));
      const options = await generateRegistrationOptions({
        rpName: "Koel", rpID: site.id, userName: email, userDisplayName: email, userID: new Uint8Array(createHash("sha256").update(`passkey:${userId}`).digest()),
        challenge: new Uint8Array(randomBytes(32)), attestationType: "none", timeout: LIFE, excludeCredentials: have.map((x) => ({ id: x.id, transports: routes(x.transports) })),
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      });
      await remember("add", options.challenge, userId);
      return options;
    },

    /** Keep a new one. Null if it does not check out. */
    async add(site: Site, userId: string, response: unknown, wrapped: string, device: string): Promise<Passkey | null> {
      const r = response as RegistrationResponseJSON;
      const done = await verifyRegistrationResponse({ response: r, expectedOrigin: site.origin, expectedRPID: site.id, requireUserVerification: true, expectedChallenge: (challenge) => take("add", challenge, userId) }).catch(() => null);
      if (!done?.verified) return null;
      const { credential, aaguid } = done.registrationInfo;
      const transports = (credential.transports ?? []).filter((x) => /^[a-z-]{2,20}$/.test(x)).slice(0, 8);
      const key = transports.length > 0 && transports.every((x) => x === "usb" || x === "nfc" || x === "ble");
      const made: Passkey = { id: credential.id, name: KEEPERS[aaguid] ?? (key ? "Security key" : device), wrapped, createdAt: Date.now(), lastUsed: null };
      const [row] = await q.insert(p).values({ ...made, userId, publicKey: Buffer.from(credential.publicKey).toString("base64url"), counter: credential.counter, transports: JSON.stringify(transports) }).onConflictDoNothing().returning({ id: p.id });
      return row ? made : null;
    },

    /** Put the question. Somebody who is signed in is asked for a passkey of their own, anyone else for whichever they have. */
    async toAsk(site: Site, userId: string | null) {
      const have = userId ? await q.select({ id: p.id, transports: p.transports }).from(p).where(eq(p.userId, userId)) : [];
      const options = await generateAuthenticationOptions({ rpID: site.id, challenge: new Uint8Array(randomBytes(32)), timeout: LIFE, userVerification: "required", allowCredentials: have.map((x) => ({ id: x.id, transports: routes(x.transports) })) });
      await remember(userId ? "prove" : "sign-in", options.challenge, userId ?? "");
      return options;
    },

    /** Whose passkey answered, and its locked copy of the vault key. */
    signIn: (site: Site, response: unknown) => check("sign-in", site, response, ""),
    /** Whether somebody who is signed in has one of their passkeys at hand right now. */
    proves: async (site: Site, userId: string, response: unknown): Promise<boolean> => !!response && !!(await check("prove", site, response, userId)),

    rename: async (userId: string, id: string, to: string): Promise<boolean> => (await q.update(p).set({ name: to }).where(and(eq(p.id, id), eq(p.userId, userId))).returning({ id: p.id })).length === 1,
    remove: async (userId: string, id: string): Promise<string | null> => (await q.delete(p).where(and(eq(p.id, id), eq(p.userId, userId))).returning({ name: p.name }))[0]?.name ?? null,
  };
}
export type Passkeys = ReturnType<typeof createPasskeys>;
