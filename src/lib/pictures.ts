import { useEffect } from "react";
import { openBytes, sealBytes } from "../../shared/crypto.ts";
import { PROVIDERS } from "../../shared/providers.ts";
import { api, type Picture } from "./api.ts";
import * as idb from "./idb.ts";
import { cacheKey, onClose, session } from "./session.ts";
import { createStore, useStore } from "./store.ts";

/** Pictures of people and companies. Asked for once, kept encrypted on this device, never needed. */

type Kept = { pic: Picture | null; at: number };
const DAY = 86_400_000;
const FRESH = { hit: 30 * DAY, miss: 7 * DAY };
const known = new Map<string, Kept>();
const asked = new Set<string>();
const store = createStore({ version: 0 });

/** At these, the part after the @ says nothing about who someone is. */
const SHARED = new Set([...PROVIDERS.flatMap((p) => p.domains), "qq.com", "163.com", "126.com", "mail.ru", "naver.com", "web.de", "t-online.de", "orange.fr", "free.fr", "libero.it", "rediffmail.com", "comcast.net", "hey.com", "tutanota.com", "tuta.com", "duck.com", "privaterelay.appleid.com"]);

/** news.shop.example.co.uk belongs to example.co.uk. Close enough without shipping the full public list. */
export function siteOf(email: string): string | undefined {
  const domain = email.toLowerCase().split("@")[1] ?? "";
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || SHARED.has(domain)) return undefined;
  const parts = domain.split(".");
  const two = parts.length > 2 && parts.at(-1)!.length === 2 && /^(co|com|org|net|ac|gov|edu|or|ne|go)$/.test(parts.at(-2)!);
  return parts.slice(two ? -3 : -2).join(".");
}

const digest = async (email: string): Promise<string> => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email)))].map((b) => b.toString(16).padStart(2, "0")).join("");

let timer: ReturnType<typeof setTimeout> | undefined;
function want(email: string): void {
  if (asked.has(email)) return;
  asked.add(email);
  timer ??= setTimeout(() => {
    timer = undefined;
    void find([...asked].filter((e) => !known.has(e)).slice(0, 40));
  }, 40);
}

async function find(emails: string[]): Promise<void> {
  if (!emails.length || session.get().status !== "open" || session.get().demo) return;
  const key = cacheKey();
  const hashes = await Promise.all(emails.map(digest));
  const stored = await idb.getMany<Uint8Array<ArrayBuffer>>("bodies", hashes.map((h) => `picture|${h}`)).catch(() => []);
  const missing: { h: string; d?: string }[] = [];
  await Promise.all(emails.map(async (email, i) => {
    const old = stored[i] && (await openBytes<Kept>(key, stored[i]).catch(() => undefined));
    if (old) known.set(email, old);
    if (!old || Date.now() - old.at > (old.pic ? FRESH.hit : FRESH.miss)) missing.push({ h: hashes[i], d: siteOf(email) });
  }));
  if (known.size) store.set((s) => ({ version: s.version + 1 }));
  if (!missing.length) return;
  try {
    const got = await api.mail.pictures(missing);
    const now = Date.now();
    const save: [string, unknown][] = [];
    for (const [i, email] of emails.entries()) {
      const pic = got[hashes[i]];
      if (pic === undefined) continue;
      known.set(email, { pic, at: now });
      save.push([`picture|${hashes[i]}`, await sealBytes(key, { pic, at: now } satisfies Kept)]);
    }
    void idb.putMany("bodies", save).catch(() => {});
    store.set((s) => ({ version: s.version + 1 }));
  } catch {
    // No connection, or none to be had. The tile is there already, so nobody is waiting for this.
  } finally {
    // Anything left unanswered may be asked again the next time it is on screen, but not at once.
    setTimeout(() => emails.forEach((e) => !known.has(e) && asked.delete(e)), 60_000);
  }
}

onClose(() => {
  known.clear();
  asked.clear();
  clearTimeout(timer);
  timer = undefined;
});

/** `look` false shows a picture that is already here, without asking for one. */
export function usePicture(email: string, look = true): Picture | null {
  const id = email.toLowerCase();
  useStore(store, (s) => s.version);
  const on = useStore(session, (s) => s.vault.settings.pictures);
  const own = useStore(session, (s) => s.vault.accounts.find((a) => a.email.toLowerCase() === id)?.picture);
  useEffect(() => {
    if (on && look && !own && id.includes("@") && !known.has(id)) want(id);
  }, [id, on, look, own]);
  if (own) return { src: own };
  return (on && known.get(id)?.pic) || null;
}
