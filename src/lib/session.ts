import { aesKey, b64, deriveMaster, deriveRecovery, type Kdf, newKdf, newRecoveryKey, open, openJson, random, seal, sealJson, sha256, wrapFor } from "../../shared/crypto.ts";
import { emptyVault, type Vault } from "../../shared/types.ts";
import { mergeVaults, normaliseVault } from "../../shared/vault.ts";
import "./argon.ts";
import { api, ApiError, type Me, type Passkey, whenExpired, whenRenewed } from "./api.ts";
import * as idb from "./idb.ts";
import { askLocally, type AskOptions, askPasskey, canPasskey, dropPasskey, makePasskey } from "./passkeys.ts";
import { createStore } from "./store.ts";

/**
 * The master login. `locked` means this device knows an account but does not hold the key right
 * now. Unlocking never needs the network: the wrapped key and the vault are kept on the device.
 */
export type Status = "loading" | "new" | "locked" | "open";

type Saved = {
  email: string; kdf: Kdf; wrapped: string; vault: string; version: number; synced: boolean; dirty?: boolean;
  /** The passkeys that open this login, each with its own copy of the vault key. Kept so they work offline too. */
  keys?: { id: string; wrapped: string }[];
};

export const session = createStore<{ status: Status; email: string; vault: Vault; demo: boolean; saving: "idle" | "saving" | "offline"; expired: boolean; synced: boolean }>({
  status: "loading", email: "", vault: emptyVault(), demo: false, saving: "idle", expired: false, synced: false,
});

let key: CryptoKey | null = null;
let saved: Saved | null = null;
/**
 * What the master password gave, for a few minutes after it was typed. It lets somebody add a passkey right away
 * without typing it again. After that, or once Koel is locked, it is gone.
 */
let fresh: { raw: Uint8Array<ArrayBuffer>; authKey: string; until: number } | null = null;
const hold = (raw: Uint8Array<ArrayBuffer>, authKey: string): void => {
  const mine = (fresh = { raw, authKey, until: Date.now() + 5 * 60_000 });
  setTimeout(() => { if (fresh === mine) fresh = null; }, 5 * 60_000);
};
const hooks = { open: [] as (() => void)[], close: [] as (() => void)[] };
export const onOpen = (fn: () => void): void => void hooks.open.push(fn);
export const onClose = (fn: () => void): void => void hooks.close.push(fn);

export function cacheKey(): CryptoKey {
  if (!key) throw new Error("locked");
  return key;
}
export const vault = (): Vault => session.get().vault;

const pack = async (k: CryptoKey, raw: Uint8Array<ArrayBuffer>) => {
  const s = await seal(k, raw);
  return `${s.iv}.${s.ct}`;
};
const unpack = (k: CryptoKey, text: string) => {
  const [iv, ct] = text.split(".");
  return open(k, { iv, ct });
};

async function begin(raw: Uint8Array<ArrayBuffer>, record: Saved): Promise<void> {
  key = await aesKey(raw);
  saved = record;
  const v = normaliseVault(await openJson<Vault>(key, record.vault));
  // The key is stored in a form the browser will use but never hand back, so a reload stays signed in.
  await idb.putMany("meta", [["login", record], ["key", key], ["seen", Date.now()]]);
  // From now on the front page leads straight to the mail on this device.
  localStorage.setItem("koel:here", "1");
  session.set({ status: "open", email: record.email, vault: v, demo: false, expired: false, synced: record.synced });
  for (const fn of hooks.open) fn();
  if (record.dirty) void flush();
}

/**
 * The vault as the server has it, together with changes made here that never reached it. That happens when
 * the password was changed on another device: this one is signed out at once, but can still be used.
 */
async function withUnsaved(raw: Uint8Array<ArrayBuffer>, email: string, data: string): Promise<{ vault: string; dirty?: boolean }> {
  if (!saved?.dirty || !saved.synced || saved.email !== email) return { vault: data };
  try {
    const k = await aesKey(raw);
    const [mine, theirs] = await Promise.all([saved.vault, data].map((v) => openJson<Vault>(k, v)));
    return { vault: await sealJson(k, mergeVaults(normaliseVault(mine), normaliseVault(theirs))), dirty: true };
  } catch {
    // Another vault altogether: a login that was deleted and made again.
    return { vault: data };
  }
}

export async function start(): Promise<void> {
  const [record, stored, seen] = await idb.getMany<unknown>("meta", ["login", "key", "seen"]).catch(() => []);
  if (!record) return session.set({ status: "new" });
  saved = record as Saved;
  if (!stored) return session.set({ status: "locked", email: saved.email, synced: saved.synced });
  key = stored as CryptoKey;
  try {
    const v = normaliseVault(await openJson<Vault>(key, saved.vault));
    const limit = v.settings.autoLockMinutes;
    if (limit && Date.now() - Number(seen ?? 0) > limit * 60_000) return await lock();
    session.set({ status: "open", email: saved.email, vault: v, synced: saved.synced });
    for (const fn of hooks.open) fn();
  } catch {
    key = null;
    session.set({ status: "locked", email: saved.email, synced: saved.synced });
  }
}

/* Creating, unlocking, signing in */

export type NewLogin = {
  email: string; password: string; vault: Vault; synced: boolean; google?: boolean;
  /** From the email that confirms the address. */
  code?: string;
  /** Erase the login that is there first. */
  over?: boolean;
};

/** Make a master login. Returns the recovery key, which is shown once and stored nowhere. */
export async function create({ email, password, vault: first, synced, google, code, over }: NewLogin): Promise<string> {
  const kdf = newKdf();
  const { authKey, kek } = await deriveMaster(password, kdf);
  const raw = random(32);
  const recoveryKey = newRecoveryKey();
  const recovery = await deriveRecovery(recoveryKey);
  const wrapped = await pack(kek, raw);
  const recoveryWrapped = await pack(recovery.kek, raw);
  const data = await sealJson(await aesKey(raw), first);
  let version = 0;
  if (synced) version = (await (google ? api.setup : api.register)({ email, kdf, authKey, wrapped, recoveryAuth: recovery.authKey, recoveryWrapped, vault: data, code, over })).version;
  // Starting over on a device that still has the old login: nothing of it can be opened any more.
  if (saved) await clearDevice();
  if (!synced) await idb.put("meta", "recovery", { auth: await sha256(recovery.authKey), wrapped: recoveryWrapped });
  await begin(raw, { email, kdf, wrapped, vault: data, version, synced });
  hold(raw, authKey);
  return recoveryKey;
}

export async function signIn(email: string, password: string): Promise<void> {
  const kdf = await api.params(email);
  const { authKey, kek } = await deriveMaster(password, kdf);
  const got = await api.login(email, authKey);
  if (saved?.email !== email) await idb.clear("index", "bodies");
  const raw = await unpack(kek, got.wrapped);
  await begin(raw, { email, kdf, wrapped: got.wrapped, version: got.version, synced: true, keys: keysOf(email), ...(await withUnsaved(raw, email, got.vault)) });
  hold(raw, authKey);
}
const keysOf = (email: string) => (saved?.email === email ? saved.keys : undefined);

/** Google already said who this is, so the password is only needed here, to open the vault. */
export async function openAfterGoogle({ email, login }: Me, password: string): Promise<void> {
  const { kdf, wrapped, vault: data, version } = login!;
  const { authKey, kek } = await deriveMaster(password, kdf);
  const raw = await unpack(kek, wrapped).catch(() => Promise.reject(new Error("That is not your master password.")));
  if (saved?.email !== email) await idb.clear("index", "bodies");
  await begin(raw, { email, kdf, wrapped, version, synced: true, keys: keysOf(email), ...(await withUnsaved(raw, email, data)) });
  hold(raw, authKey);
}

async function rawKey(password: string): Promise<{ raw: Uint8Array<ArrayBuffer>; authKey: string }> {
  if (!saved) throw new Error("There is no login on this device.");
  const { authKey, kek } = await deriveMaster(password, saved.kdf);
  try {
    return { raw: await unpack(kek, saved.wrapped), authKey };
  } catch {
    throw new Error("That is not your master password.");
  }
}

export async function unlock(password: string): Promise<void> {
  try {
    const { raw, authKey } = await rawKey(password);
    await begin(raw, saved!);
    hold(raw, authKey);
    // Refresh the server session quietly. Being offline is no reason to keep someone out of their mail.
    if (saved!.synced) void api.login(saved!.email, authKey).then(() => pull()).catch(() => {});
  } catch (err) {
    // The password may have been changed on another device.
    if (saved?.synced && navigator.onLine) return signIn(saved.email, password).catch(() => Promise.reject(err));
    throw err;
  }
}

export async function lock(): Promise<void> {
  await flush();
  key = null;
  fresh = null;
  await idb.del("meta", "key");
  for (const fn of hooks.close) fn();
  session.set({ status: "locked", vault: emptyVault() });
}

/** Sign out and leave nothing on this device. */
export async function signOut(): Promise<void> {
  if (session.get().demo) return leaveDemo();
  await flush();
  if (saved?.synced) await api.logout().catch(() => {});
  await wipe();
}

async function clearDevice(): Promise<void> {
  key = null;
  fresh = null;
  saved = null;
  for (const fn of hooks.close) fn();
  await idb.clear("meta", "index", "bodies");
  for (const k of ["koel:setup", "koel:ui", "koel:here", "koel:widths"]) localStorage.removeItem(k);
  sessionStorage.removeItem("koel:place");
}

async function wipe(): Promise<void> {
  await clearDevice();
  session.set({ status: "new", email: "", vault: emptyVault(), demo: false });
}

export async function recover(email: string, recoveryKey: string, password: string): Promise<string> {
  const old = await deriveRecovery(recoveryKey);
  const synced = !!api.config?.sync;
  let raw: Uint8Array<ArrayBuffer>;
  let data: string;
  let version = 0;
  let dirty = false;
  if (synced) {
    const got = await api.recover(email, old.authKey);
    raw = await unpack(old.kek, got.recoveryWrapped);
    version = got.version;
    ({ vault: data, dirty = false } = await withUnsaved(raw, email, got.vault));
  } else {
    const local = await idb.get<{ auth: string; wrapped: string }>("meta", "recovery");
    if (!saved || !local || local.auth !== (await sha256(old.authKey))) throw new Error("That recovery key does not match.");
    raw = await unpack(old.kek, local.wrapped);
    data = saved.vault;
  }
  return replacePassword(raw, { email, vault: data, version, synced, dirty }, password, { recoveryAuth: old.authKey });
}

/** `current` is null for somebody who forgot it and has a passkey instead. */
export async function changePassword(current: string | null, next: string): Promise<string> {
  await flush();
  if (current === null) {
    const { raw, answer } = await byPasskey();
    return replacePassword(raw, saved!, next, { passkey: answer });
  }
  const { raw, authKey } = await rawKey(current);
  // The same password again means that only the recovery key is new.
  return replacePassword(raw, saved!, next, { currentAuthKey: authKey, ...(current === next ? { keyOnly: true } : {}) });
}

/** A new password also means a new recovery key: the old one may be why the password changed. */
async function replacePassword(raw: Uint8Array<ArrayBuffer>, at: Omit<Saved, "kdf" | "wrapped">, password: string, proof: object): Promise<string> {
  const kdf = newKdf();
  const { authKey, kek } = await deriveMaster(password, kdf);
  const recoveryKey = newRecoveryKey();
  const recovery = await deriveRecovery(recoveryKey);
  const wrapped = await pack(kek, raw);
  const recoveryWrapped = await pack(recovery.kek, raw);
  if (at.synced) await api.changePassword({ ...proof, kdf, authKey, wrapped, newRecoveryAuth: recovery.authKey, newRecoveryWrapped: recoveryWrapped });
  else await idb.put("meta", "recovery", { auth: await sha256(recovery.authKey), wrapped: recoveryWrapped });
  // While the mail is open only the lock changes. The page stays where it is, because the new key is about to
  // be shown there, and whatever was changed in the meantime stays too.
  if (session.get().status === "open" && saved) {
    await store({ ...saved, kdf, wrapped });
    session.set({ expired: false });
  } else await begin(raw, { ...at, kdf, wrapped, keys: keysOf(at.email) });
  hold(raw, authKey);
  return recoveryKey;
}

export async function deleteLogin(password: string): Promise<void> {
  const { authKey } = await rawKey(password);
  if (saved!.synced) await api.deleteLogin(authKey);
  await wipe();
}

/** An agent key carries its own wrapped copy of the vault key, so making one needs the password again. */
export async function wrapForAgent(password: string, secret: string): Promise<string> {
  return wrapFor(secret, (await rawKey(password)).raw);
}
export const newSecret = (prefix: string): string => prefix + b64(random(32));

/* Passkeys */

/** Keep the passkeys this device may need offline. */
const keepKeys = async (keys: { id: string; wrapped: string }[]): Promise<void> => { if (saved) await store({ ...saved, keys: keys.map(({ id, wrapped }) => ({ id, wrapped })) }); };

/** The passkeys of this login. One that lives on this device only has no list on a server, and no names. */
export async function listPasskeys(): Promise<Passkey[]> {
  if (!saved?.synced) return (saved?.keys ?? []).map((k) => ({ name: "Passkey", createdAt: 0, lastUsed: null, ...k }));
  const list = await api.passkeys();
  await keepKeys(list);
  return list;
}

/** Ask for a passkey of the person who is signed in. */
async function byPasskey(): Promise<{ raw: Uint8Array<ArrayBuffer>; answer: object }> {
  if (!saved) throw new Error("There is no login on this device.");
  const a = saved.synced ? await askPasskey(await api.passkeyToAsk(true)) : await askLocally((saved.keys ?? []).map((k) => k.id));
  const mine = (saved.keys ?? []).find((k) => k.id === a.id) ?? (saved.synced ? (await listPasskeys()).find((k) => k.id === a.id) : undefined);
  if (!mine) throw new Error("That passkey belongs to another login.");
  return { raw: await unpack(a.kek, mine.wrapped), answer: a.answer };
}

/** Whether the master password was typed just now, so that it need not be asked again. */
export const justTyped = (): boolean => !!fresh && fresh.until > Date.now();

/** Add a passkey. Proof comes from the password just typed, the one given here, or a passkey that is there already (null). */
export async function addPasskey(password?: string | null): Promise<void> {
  if (!saved) throw new Error("There is no login on this device.");
  const proof = password === null ? await byPasskey() : password !== undefined ? await rawKey(password) : justTyped() ? fresh! : null;
  if (!proof) throw new Error("Type your master password first.");
  if (!saved.synced) {
    const made = await makePasskey({
      challenge: b64(random(32)), rp: { id: location.hostname, name: "Koel" }, user: { id: b64(random(16)), name: saved.email, displayName: saved.email }, pubKeyCredParams: [-7, -257].map((alg) => ({ type: "public-key", alg })),
      excludeCredentials: (saved.keys ?? []).map((k) => ({ id: k.id })), authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    return keepKeys([...(saved.keys ?? []), { id: made.id, wrapped: await pack(made.kek, proof.raw) }]);
  }
  const made = await makePasskey(await api.passkeyToAdd());
  const wrapped = await pack(made.kek, proof.raw);
  try {
    await api.addPasskey({ response: made.answer, wrapped, ...("authKey" in proof ? { authKey: proof.authKey } : { passkey: proof.answer }) });
  } catch (err) {
    dropPasskey(made.id);
    throw err;
  }
  await keepKeys([...(saved.keys ?? []), { id: made.id, wrapped }]);
}

export async function removePasskey(id: string): Promise<void> {
  if (saved?.synced) await api.removePasskey(id);
  await keepKeys((saved?.keys ?? []).filter((k) => k.id !== id));
  if (canPasskey()) dropPasskey(id);
}

/** Sign in, or unlock this device, with a passkey alone. */
export async function signInWithPasskey(): Promise<void> {
  const mine = saved;
  const offline = async (): Promise<void> => {
    if (!mine?.keys?.length) throw new Error(mine ? "Passkeys need a connection the first time. Use your master password." : "You seem to be offline.");
    const a = await askLocally(mine.keys.map((k) => k.id));
    const box = mine.keys.find((k) => k.id === a.id);
    if (!box) throw new Error("That passkey belongs to another login.");
    await begin(await unpack(a.kek, box.wrapped), mine);
  };
  if (mine && !mine.synced) return offline();
  let question: AskOptions;
  try {
    question = await api.passkeyToAsk(false);
  } catch (err) {
    if (err instanceof ApiError && !err.status) return offline();
    throw err;
  }
  const a = await askPasskey(question);
  const got = await api.passkeyLogin(a.answer).catch((err: ApiError) => {
    if (err.code === "unknown") dropPasskey(a.id);
    throw err;
  });
  const raw = await unpack(a.kek, got.key);
  if (saved?.email !== got.email) await idb.clear("index", "bodies");
  await begin(raw, { email: got.email, kdf: got.kdf, wrapped: got.wrapped, version: got.version, synced: true, keys: [...(keysOf(got.email) ?? []).filter((k) => k.id !== a.id), { id: a.id, wrapped: got.key }], ...(await withUnsaved(raw, got.email, got.vault)) });
}

/* Saving the vault */

let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | null = null;

/** Change something in the vault. The screen updates now; saving and syncing follow. */
export function update(change: (v: Vault) => void): void {
  const next = structuredClone(vault());
  change(next);
  session.set({ vault: next });
  if (session.get().demo) return;
  if (saved) saved.dirty = true;
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), 400);
}

export function flush(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  running = (running ?? Promise.resolve()).then(save, save);
  return running;
}

async function store(record: Saved): Promise<void> {
  saved = record;
  await idb.put("meta", "login", record);
}

async function save(): Promise<void> {
  if (!key || !saved?.dirty || session.get().demo) return;
  session.set({ saving: "saving" });
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = vault();
      const data = await sealJson(key, current);
      await store({ ...saved!, vault: data, dirty: true });
      if (!saved!.synced) {
        await store({ ...saved!, dirty: false });
        break;
      }
      const res = await api.putVault(saved!.version, data);
      if (!res.clash) {
        await store({ ...saved!, version: res.version, dirty: vault() !== current });
        if (vault() === current) break;
        continue;
      }
      const theirs = normaliseVault(await openJson<Vault>(key, res.clash));
      session.set({ vault: mergeVaults(vault(), theirs) });
      saved = { ...saved!, version: res.version };
    }
    session.set({ saving: "idle" });
  } catch (err) {
    session.set({ saving: "offline" });
    if (!(err instanceof ApiError)) throw err;
  }
}

/** Fetch what other devices and agents changed. */
/** A change that has not reached the server yet. */
export const unsaved = (): boolean => !!saved?.synced && !!saved.dirty;

export async function pull(): Promise<void> {
  if (!key || !saved?.synced || session.get().demo) return;
  if (saved.dirty) return flush();
  const got = await api.getVault(saved.version);
  if (!got || !key) return;
  const theirs = normaliseVault(await openJson<Vault>(key, got.data));
  const merged = mergeVaults(vault(), theirs);
  await store({ ...saved, version: got.version, vault: got.data });
  session.set({ vault: merged });
}

/** Save now and report whether this exact change reached the server first. Used to claim a scheduled send. */
export async function commit(change: (v: Vault) => void): Promise<void> {
  update(change);
  await flush();
  if (saved?.dirty) throw new ApiError("You seem to be offline.", 0);
}

// The server forgot this browser's sign-in. Mail kept here stays readable; new mail needs the password once more.
whenExpired(() => {
  if (session.get().status === "open" && saved?.synced) session.set({ expired: true });
});
whenRenewed((accountId, refresh) => {
  const a = vault().accounts.find((x) => x.id === accountId);
  if (a?.auth.type === "oauth" && a.auth.refresh !== refresh) {
    update((v) => {
      const x = v.accounts.find((y) => y.id === accountId);
      if (x?.auth.type === "oauth") {
        x.auth.refresh = refresh;
        x.t = Date.now();
      }
    });
  }
});

/* Demo */

export function enterDemo(v: Vault): void {
  session.set({ status: "open", email: "demo@koel.email", vault: v, demo: true, synced: false, expired: false });
  for (const fn of hooks.open) fn();
}

export function leaveDemo(): void {
  for (const fn of hooks.close) fn();
  session.set({ status: "loading", demo: false, vault: emptyVault(), email: "" });
  void start();
}

/** Note activity, and lock once the chosen time has passed without any. */
let lastSeen = 0;
export function touch(): void {
  const now = Date.now();
  if (now - lastSeen < 20_000 || session.get().status !== "open" || session.get().demo) return;
  lastSeen = now;
  void idb.put("meta", "seen", now);
}
if (typeof window !== "undefined") {
  setInterval(() => {
    const limit = vault().settings.autoLockMinutes;
    if (limit && lastSeen && session.get().status === "open" && !session.get().demo && Date.now() - lastSeen > limit * 60_000) void lock();
  }, 15_000);
}
