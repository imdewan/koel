import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";
import { after, before, test } from "node:test";
import { serve } from "@hono/node-server";
import { eq } from "drizzle-orm";
import { createApp } from "../server/app.ts";
import type { Db } from "../server/db/index.ts";
import * as k from "../shared/crypto.ts";
import { emptyVault } from "../shared/types.ts";
import { openTestDb } from "./support/world.ts";

let db: Db;
let base = "";
let server: ReturnType<typeof serve>;
const run = Date.now();
const address = (name: string) => `${name}-${run}@example.com`;
const names = ["keys", "other", "many", "over", "gone"];

before(async () => {
  db = await openTestDb();
  const app = createApp({ mode: "web", db, secret: "test-secret-that-is-long-enough-for-anyone" });
  await new Promise<void>((done) => {
    server = serve({ fetch: app.fetch, port: 0 }, (info) => {
      base = `http://localhost:${info.port}`;
      done();
    });
  });
});
after(async () => {
  server.close();
  (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
  for (const n of names) await db.q.delete(db.t.users).where(eq(db.t.users.email, address(n)));
  await db.close();
});

/* A browser with a passkey in it */

class Browser {
  jar = new Map<string, string>();
  async go(method: string, path: string, data?: unknown): Promise<{ status: number; data: any }> {
    const res = await fetch(base + path, { method, body: data === undefined ? undefined : JSON.stringify(data), headers: { "x-koel": "1", "content-type": "application/json", cookie: [...this.jar].map(([a, b]) => `${a}=${b}`).join("; ") } });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      if (/max-age=0/i.test(line)) this.jar.delete(pair.slice(0, at));
      else this.jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return { status: res.status, data: await res.json() };
  }
}

/** Just enough CBOR for what an authenticator says when it makes a key. */
function cbor(v: unknown): Buffer {
  const head = (major: number, n: number) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
  if (typeof v === "number") return v < 0 ? head(1, -1 - v) : head(0, v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), v]);
  const all = [...(v as Map<unknown, unknown>)];
  return Buffer.concat([head(5, all.length), ...all.flatMap(([a, b]) => [cbor(a), cbor(b)])]);
}
const sha = (x: string | Buffer) => createHash("sha256").update(x).digest();

class Key {
  id = randomBytes(16);
  pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  uses = 0;
  /** What this key works out for this site, and never tells the server. */
  secret = randomBytes(32);
  #about(flags: number, more = Buffer.alloc(0), site = "localhost"): Buffer {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(++this.uses);
    return Buffer.concat([sha(site), Buffer.from([flags]), count, more]);
  }
  #client(type: string, challenge: string, origin: string): Buffer { return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false })); }
  make(challenge: string, origin = base) {
    const { x, y } = (this.pair.publicKey as KeyObject).export({ format: "jwk" }) as { x: string; y: string };
    const cose = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x, "base64url")], [-3, Buffer.from(y, "base64url")]]));
    const about = this.#about(0x45, Buffer.concat([Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, cose]));
    const attestation = cbor(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", about]]));
    const id = this.id.toString("base64url");
    return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: this.#client("webauthn.create", challenge, origin).toString("base64url"), attestationObject: attestation.toString("base64url"), transports: ["internal"] } };
  }
  answer(challenge: string, { origin = base, flags = 0x05, site = "localhost" } = {}) {
    const about = this.#about(flags, undefined, site);
    const client = this.#client("webauthn.get", challenge, origin);
    const id = this.id.toString("base64url");
    return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: client.toString("base64url"), authenticatorData: about.toString("base64url"), signature: sign("sha256", Buffer.concat([about, sha(client)]), this.pair.privateKey).toString("base64url") } };
  }
}

const pack = async (key: CryptoKey, raw: Uint8Array) => { const s = await k.seal(key, raw as never); return `${s.iv}.${s.ct}`; };
async function choose(password: string, vaultKey = k.random(32)) {
  const kdf = k.newKdf();
  const { authKey, kek } = await k.deriveMaster(password, kdf);
  const recovery = await k.deriveRecovery(k.newRecoveryKey());
  return { vaultKey, kdf, authKey, wrapped: await pack(kek, vaultKey), recoveryAuth: recovery.authKey, recoveryWrapped: await pack(recovery.kek, vaultKey), vault: await k.sealJson(await k.aesKey(vaultKey), emptyVault()) };
}
async function join(name: string) {
  const b = new Browser();
  const { vaultKey, ...mine } = await choose("four quiet random words");
  assert.equal((await b.go("POST", "/api/auth/register", { email: address(name), ...mine })).status, 200);
  return { b, vaultKey, authKey: mine.authKey };
}
const question = async (b: Browser, prove = false): Promise<string> => (await b.go("POST", "/api/auth/passkey/options", { prove })).data.challenge;
async function add(b: Browser, key: Key, vaultKey: Uint8Array, proof: object, origin?: string) {
  const { data } = await b.go("POST", "/api/auth/passkeys/options");
  return b.go("POST", "/api/auth/passkeys", { response: key.make(data.challenge, origin), wrapped: await pack(await k.derivePasskey(key.secret as never), vaultKey), ...proof });
}

/* The tests */

test("a passkey signs in and opens the vault, and the server never sees what opens it", async () => {
  const { b, vaultKey, authKey } = await join("keys");
  const key = new Key();
  // A browser that is signed in is not enough to add one.
  assert.equal((await add(b, key, vaultKey, {})).status, 401);
  assert.equal((await add(b, key, vaultKey, { authKey: "wrong" })).status, 401);
  const made = await add(b, key, vaultKey, { authKey });
  assert.equal(made.status, 200);
  assert.equal(made.data.id, key.id.toString("base64url"));

  const fresh = new Browser();
  const signed = await fresh.go("POST", "/api/auth/passkey", { response: key.answer(await question(fresh)) });
  assert.equal(signed.status, 200);
  assert.equal(signed.data.email, address("keys"));
  const [iv, ct] = signed.data.key.split(".");
  assert.deepEqual(await k.open(await k.derivePasskey(key.secret as never), { iv, ct }), vaultKey);
  assert.equal((await fresh.go("GET", "/api/vault")).status, 200);
  const saved = JSON.stringify(await db.q.select().from(db.t.passkeys));
  assert.ok(!saved.includes(key.secret.toString("base64url")) && !saved.includes(Buffer.from(vaultKey).toString("base64url")));

  // With one of them at hand, another can be added without the password.
  const second = new Key();
  assert.equal((await add(fresh, second, vaultKey, { passkey: key.answer(await question(fresh, true)) })).status, 200);
  assert.equal((await b.go("GET", "/api/auth/passkeys")).data.passkeys.length, 2);

  // A name, and taking one away. The other still works.
  const id = encodeURIComponent(key.id.toString("base64url"));
  assert.equal((await b.go("PUT", `/api/auth/passkeys/${id}`, { name: " " })).status, 400);
  assert.equal((await b.go("PUT", `/api/auth/passkeys/${id}`, { name: "My phone" })).status, 200);
  assert.deepEqual((await b.go("GET", "/api/auth/passkeys")).data.passkeys.map((p: { name: string }) => p.name).includes("My phone"), true);
  await b.go("DELETE", `/api/auth/passkeys/${id}`);
  const late = new Browser();
  const no = await late.go("POST", "/api/auth/passkey", { response: key.answer(await question(late)) });
  assert.equal(no.status, 401);
  assert.equal(no.data.code, "unknown");
  assert.equal((await late.go("POST", "/api/auth/passkey", { response: second.answer(await question(late)) })).status, 200);
});

test("an answer counts once, for this site, this question and this person", async () => {
  const { b, vaultKey, authKey } = await join("other");
  const key = new Key();
  assert.equal((await add(b, key, vaultKey, { authKey }, "https://koel.example")).status, 400);
  assert.equal((await add(b, key, vaultKey, { authKey })).status, 200);
  const x = new Browser();
  const turnedDown = async (response: object) => assert.equal((await x.go("POST", "/api/auth/passkey", { response })).status, 401);

  const good = key.answer(await question(x));
  assert.equal((await x.go("POST", "/api/auth/passkey", { response: good })).status, 200);
  await turnedDown(good);
  await turnedDown(key.answer(await question(x), { origin: "https://evil.example" }));
  await turnedDown(key.answer(await question(x), { site: "evil.example" }));
  // Touched, but without a finger, face or PIN.
  await turnedDown(key.answer(await question(x), { flags: 0x01 }));
  await turnedDown(key.answer(randomBytes(32).toString("base64url")));
  await turnedDown(new Key().answer(await question(x)));
  await turnedDown({});
  // A question for signing in is no proof for adding, and the other way round.
  assert.equal((await add(b, new Key(), vaultKey, { passkey: key.answer(await question(b)) })).status, 401);
  await turnedDown(key.answer(await question(b, true)));
  // Somebody else's passkey proves nothing here, and cannot be renamed or removed from here.
  const c = await join("gone");
  assert.equal((await add(c.b, new Key(), c.vaultKey, { passkey: key.answer(await question(c.b, true)) })).status, 401);
  const id = encodeURIComponent(key.id.toString("base64url"));
  assert.equal((await c.b.go("PUT", `/api/auth/passkeys/${id}`, { name: "mine" })).status, 404);
  await c.b.go("DELETE", `/api/auth/passkeys/${id}`);
  assert.equal((await b.go("GET", "/api/auth/passkeys")).data.passkeys.length, 1);
  assert.equal((await new Browser().go("GET", "/api/auth/passkeys")).status, 401);
});

test("with a passkey at hand, a forgotten master password can be replaced", async () => {
  const { b, vaultKey, authKey } = await join("over");
  const key = new Key();
  await add(b, key, vaultKey, { authKey });
  const x = new Browser();
  await x.go("POST", "/api/auth/passkey", { response: key.answer(await question(x)) });
  const next = await choose("another four random words", vaultKey);
  const change = { authKey: next.authKey, kdf: next.kdf, wrapped: next.wrapped, newRecoveryAuth: next.recoveryAuth, newRecoveryWrapped: next.recoveryWrapped };
  assert.equal((await x.go("POST", "/api/auth/password", { ...change, passkey: new Key().answer(await question(x, true)) })).status, 401);
  assert.equal((await x.go("POST", "/api/auth/password", { ...change, passkey: key.answer(await question(x, true)) })).status, 200);
  assert.equal((await new Browser().go("POST", "/api/auth/login", { email: address("over"), authKey })).status, 401);
  assert.equal((await new Browser().go("POST", "/api/auth/login", { email: address("over"), authKey: next.authKey })).status, 200);
  // The passkey opens the same vault as before.
  const y = new Browser();
  const { data } = await y.go("POST", "/api/auth/passkey", { response: key.answer(await question(y)) });
  const [iv, ct] = data.key.split(".");
  assert.deepEqual(await k.open(await k.derivePasskey(key.secret as never), { iv, ct }), vaultKey);
  // Deleting the login takes its passkeys along.
  assert.equal((await y.go("POST", "/api/auth/delete", { authKey: next.authKey })).status, 200);
  assert.equal((await db.q.select().from(db.t.passkeys).where(eq(db.t.passkeys.id, key.id.toString("base64url")))).length, 0);
});

test("a login can have many passkeys, but not without end", async () => {
  const { b, vaultKey, authKey } = await join("many");
  const [user] = await db.q.select({ id: db.t.users.id }).from(db.t.users).where(eq(db.t.users.email, address("many")));
  await db.q.insert(db.t.passkeys).values(Array.from({ length: 19 }, (_, i) => ({ id: `filler-${run}-${i}`, userId: user.id, name: "x", publicKey: "x", counter: 0, transports: "[]", wrapped: "x", createdAt: Date.now(), lastUsed: null })) as never);
  assert.equal((await add(b, new Key(), vaultKey, { authKey })).status, 200);
  const over = await add(b, new Key(), vaultKey, { authKey });
  assert.equal(over.status, 400);
  assert.match(over.data.error, /20 passkeys/);
});
