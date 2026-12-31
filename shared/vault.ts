import type { Vault } from "./types.ts";
import { DEFAULT_SETTINGS, emptyVault } from "./types.ts";

type Item = { id: string; t: number };
const LISTS = ["profiles", "accounts", "snippets", "splits", "reminders", "scheduled", "rules"] as const;

/** Tombstones older than this can no longer matter: every device has synced or been reset. */
const TOMBSTONE_LIFE = 180 * 24 * 3600_000;

function mergeList<T extends Item>(a: T[], b: T[], gone: Record<string, number>): T[] {
  const byId = new Map<string, T>();
  for (const item of a) byId.set(item.id, item);
  for (const item of b) {
    const other = byId.get(item.id);
    if (!other || item.t > other.t) byId.set(item.id, item);
  }
  return [...byId.values()].filter((item) => !(gone[item.id] >= item.t));
}

/**
 * Combine two copies of a vault. Each item is a last-writer-wins record, so two devices that
 * changed different things both keep their change, whichever order they sync in.
 */
export function mergeVaults(a: Vault, b: Vault, now = Date.now()): Vault {
  const gone: Record<string, number> = {};
  for (const source of [a.gone, b.gone]) {
    for (const [id, t] of Object.entries(source)) {
      if (now - t < TOMBSTONE_LIFE) gone[id] = Math.max(gone[id] ?? 0, t);
    }
  }
  const out = emptyVault();
  out.gone = gone;
  for (const key of LISTS) {
    (out as Record<string, unknown>)[key] = mergeList(a[key] as Item[], b[key] as Item[], gone);
  }
  out.settings = { ...DEFAULT_SETTINGS, ...(a.settings.t >= b.settings.t ? a.settings : b.settings) };
  out.profiles.sort((x, y) => x.order - y.order);
  out.accounts.sort((x, y) => x.order - y.order);
  out.splits.sort((x, y) => x.order - y.order);
  return out;
}

/** Fill in anything an older version of the app did not write. */
export function normaliseVault(raw: Partial<Vault>): Vault {
  const base = emptyVault();
  return { ...base, ...raw, v: 1, settings: { ...base.settings, ...raw.settings }, gone: raw.gone ?? {} };
}
