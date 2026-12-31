import { companyOf } from "../shared/known.ts";
import type { Mark } from "../shared/types.ts";
import { findMark, siteOf } from "./marks.ts";

/**
 * Pictures of the people in a conversation. A person's own picture comes from Gravatar, found by a hash of
 * the address. A company's comes from the certificate it publishes for its logo, or else from its website icon,
 * through DuckDuckGo or Google. Companies are looked up by their main domain, seldom, and when mail arrives rather than
 * when it is read, so nobody can tell from it whether a message was opened.
 */
export type Picture = { src: string; logo?: true; mark?: Omit<Mark, "src"> };
type Ask = { h: string; d?: string };

const KINDS = /^image\/(png|jpe?g|gif|webp|x-icon|vnd\.microsoft\.icon)$/i;
const MAX = 160 * 1024;
const kept = new Map<string, { at: number; pic: Picture | null }>();
const HIT = 24 * 3600_000;
const MISS = 6 * 3600_000;

export async function image(url: string, init: RequestInit = {}): Promise<string | null> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(5000) });
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!res.ok || !KINDS.test(type)) {
    await res.body?.cancel();
    // A clear "no" can be remembered. Anything else might work next time.
    if (res.status >= 500 || res.status === 429) throw new Error(String(res.status));
    return null;
  }
  const data = Buffer.from(await res.arrayBuffer());
  return data.length && data.length <= MAX ? `data:${type};base64,${data.toString("base64")}` : null;
}

async function remembered(key: string, find: () => Promise<Picture | null>): Promise<Picture | null> {
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < (hit.pic ? HIT : MISS)) return hit.pic;
  const pic = await find();
  if (kept.size > 2000) kept.clear();
  kept.set(key, { at: Date.now(), pic });
  return pic;
}

const person = (h: string) => remembered(`p:${h}`, async () => {
  const src = await image(`https://gravatar.com/avatar/${h}?s=144&d=404&r=g`);
  return src ? { src } : null;
});
const company = (d: string) => remembered(`d:${d}`, async () => {
  const mark = await findMark(d).catch(() => null);
  if (mark) {
    const { src, ...about } = mark;
    return { src, logo: true, mark: about };
  }
  // Google's copy is larger and covers more of the big names. It is only told about companies on our own list.
  const known = companyOf(d)?.domains[0];
  let src: string | null = null;
  if (known) for (const site of [known, `www.${known}`]) src ??= await image(`https://www.google.com/s2/favicons?domain=${site}&sz=128`).catch(() => null);
  src ??= await image(`https://icons.duckduckgo.com/ip3/${known ?? d}.ico`);
  return src ? { src, logo: true } : null;
});

/** Answers with null for "there is none", and leaves out what could not be checked just now. */
export async function pictures(asked: unknown): Promise<Record<string, Picture | null>> {
  const list = (Array.isArray(asked) ? asked : []).slice(0, 40).filter((x: Ask) => /^[0-9a-f]{64}$/.test(x?.h) && (x.d === undefined || (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(x.d) && x.d.length < 120))) as Ask[];
  const out: Record<string, Picture | null> = {};
  const next = async (): Promise<void> => {
    for (let x = list.pop(); x; x = list.pop()) {
      try {
        const site = x.d && siteOf(x.d);
        const logo = site ? await company(site) : null;
        // A confirmed logo comes first. Anyone can give an address any picture at Gravatar.
        out[x.h] = logo?.mark ? logo : ((await person(x.h)) ?? logo);
      } catch {
        // Not reachable now. The app asks again later.
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, next));
  return out;
}

/** The picture on the account someone just connected, small enough to keep in their vault. */
export async function ownPicture(provider: "google" | "microsoft", claims: Record<string, unknown>, graphToken: () => Promise<string>): Promise<string | undefined> {
  try {
    if (provider === "google") {
      const url = new URL(String(claims.picture ?? ""));
      if (url.protocol !== "https:" || !url.hostname.endsWith(".googleusercontent.com")) return undefined;
      return (await image(url.href.replace(/=s\d+-c$/, "=s144-c"), { redirect: "error" })) ?? undefined;
    }
    return (await image("https://graph.microsoft.com/v1.0/me/photos/120x120/$value", { headers: { authorization: `Bearer ${await graphToken()}` } })) ?? undefined;
  } catch {
    // Nice to have. The account works the same without it.
    return undefined;
  }
}
