/**
 * Master login.
 *
 *   password --Argon2id--> master --HKDF--> authKey   sent to the server, which stores only its hash
 *                                 --HKDF--> kek       never leaves the device, wraps the vault key
 *
 * The vault key is random. It encrypts the vault and the local mail cache. The server holds the
 * wrapped key and the encrypted vault, and can open neither.
 */
import type { argon, ArgonInput } from "./argon.ts";

export type Kdf = { alg: "argon2id"; salt: string; m: number; t: number; p: number };
export type Sealed = { iv: string; ct: string };

const enc = new TextEncoder();
const dec = new TextDecoder();

type Bytes = Uint8Array<ArrayBuffer>;

export function b64(bytes: ArrayBuffer | Uint8Array): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function unb64(text: string): Bytes {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));

export async function sha256(data: string | Bytes): Promise<string> {
  return b64(await crypto.subtle.digest("SHA-256", typeof data === "string" ? enc.encode(data) : data));
}

export function newKdf(): Kdf {
  return { alg: "argon2id", salt: b64(random(16)), m: 65536, t: 3, p: 1 };
}

async function hkdf(secret: Bytes, info: string, length = 32): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode("koel/" + info) },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

export async function aesKey(raw: Bytes, extractable = false): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, "AES-GCM", extractable, ["encrypt", "decrypt"]);
}

let run: typeof argon = async (input: ArgonInput) => (await import("./argon.ts")).argon(input);
export const setArgon = (fn: typeof argon): void => { run = fn; };

/** Password to the two keys derived from it. Takes a few hundred milliseconds on purpose. */
export async function deriveMaster(password: string, kdf: Kdf): Promise<{ authKey: string; kek: CryptoKey }> {
  if (kdf.alg !== "argon2id" || kdf.m < 19456 || kdf.m > 262144 || kdf.t < 1 || kdf.t > 12) {
    // A tampered server must not be able to ask for a derivation that is cheap to guess against.
    throw new Error("This server asked for unsafe key settings. Sign-in was stopped.");
  }
  const master = await run({ password: password.normalize("NFKC"), salt: unb64(kdf.salt), m: kdf.m, t: kdf.t, p: kdf.p });
  return { authKey: b64(await hkdf(master, "auth")), kek: await aesKey(await hkdf(master, "kek")) };
}

export async function seal(key: CryptoKey, data: Bytes): Promise<Sealed> {
  const iv = random(12);
  return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data)) };
}

export async function open(key: CryptoKey, box: Sealed): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, key, unb64(box.ct)));
}

export async function sealJson(key: CryptoKey, value: unknown): Promise<string> {
  const box = await seal(key, enc.encode(JSON.stringify(value)));
  return `${box.iv}.${box.ct}`;
}

export async function openJson<T>(key: CryptoKey, text: string): Promise<T> {
  const dot = text.indexOf(".");
  return JSON.parse(dec.decode(await open(key, { iv: text.slice(0, dot), ct: text.slice(dot + 1) }))) as T;
}

/** Binary form for the local cache: 12 bytes of IV, then the ciphertext. */
export async function sealBytes(key: CryptoKey, value: unknown): Promise<Bytes> {
  const iv = random(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(value))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}

export async function openBytes<T>(key: CryptoKey, data: Bytes): Promise<T> {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: data.subarray(0, 12) }, key, data.subarray(12));
  return JSON.parse(dec.decode(plain)) as T;
}

/* Recovery key: 160 random bits, shown once, written so it survives being copied by hand. */

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function newRecoveryKey(): string {
  const bytes = random(20);
  let bits = 0;
  let acc = 0;
  let out = "";
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(acc >> bits) & 31];
    }
  }
  return out.replace(/(.{4})(?=.)/g, "$1-");
}

export async function deriveRecovery(recoveryKey: string): Promise<{ authKey: string; kek: CryptoKey }> {
  const clean = recoveryKey.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1").replace(/[^0-9A-Z]/g, "");
  if (clean.length !== 32) throw new Error("A recovery key has 32 letters and numbers.");
  const secret = enc.encode(clean);
  return { authKey: b64(await hkdf(secret, "recovery-auth")), kek: await aesKey(await hkdf(secret, "recovery-kek")) };
}

/** What a passkey works out for this site becomes the key to its own copy of the vault key. */
export const derivePasskey = async (secret: Bytes): Promise<CryptoKey> => aesKey(await hkdf(secret, "passkey-kek"));

/* Agent keys carry their own copy of the vault key, wrapped so only the key itself can open it. */

export async function wrapFor(secret: string, vaultKey: Bytes): Promise<string> {
  const key = await aesKey(await hkdf(enc.encode(secret), "agent-wrap"));
  const box = await seal(key, vaultKey);
  return `${box.iv}.${box.ct}`;
}

export async function unwrapWith(secret: string, wrapped: string): Promise<Bytes> {
  const key = await aesKey(await hkdf(enc.encode(secret), "agent-wrap"));
  const [iv, ct] = wrapped.split(".");
  return open(key, { iv, ct });
}

/** The server never sees the password, so this is only checked where it is typed. */
export const MIN_PASSWORD = 8;

/** 0 to 4. Rough, but honest about length mattering most. */
export function passwordStrength(pw: string): number {
  if (!pw) return 0;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  const unique = new Set(pw).size;
  let bits = Math.min(pw.length, unique * 2) * (1.5 + classes * 0.9);
  if (/^(.)\1+$/.test(pw) || /password|qwerty|12345|letmein|koel/i.test(pw)) bits = Math.min(bits, 18);
  return bits < 28 ? 1 : bits < 42 ? 2 : bits < 58 ? 3 : 4;
}
