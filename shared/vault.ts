import { mergeNoted } from "./automations.ts";
import type { Scheduled, Vault } from "./types.ts";
import { DEFAULT_SETTINGS, emptyVault } from "./types.ts";

type Item = { id: string; t: number };
const LISTS = ["profiles", "accounts", "snippets", "splits", "reminders", "scheduled", "rules", "tags", "automations"] as const;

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

/** A claim this old belongs to a device that was closed before it could send. Another may take over. */
export const CLAIM_LIFE = 10 * 60_000;

/**
 * Two devices may both try to claim a scheduled send. The claim already saved on the server wins,
 * whatever the clocks say, so exactly one device believes the message is its to send. Only a claim
 * that was left lying gives way to a new one.
 */
function mergeScheduled(ours: Scheduled[], saved: Scheduled[], gone: Record<string, number>): Scheduled[] {
  const claims = new Map(saved.filter((s) => s.claimedBy).map((s) => [s.id, s]));
  return mergeList(ours, saved, gone).map((s) => {
    const claim = claims.get(s.id);
    if (!claim || s.claimedBy === claim.claimedBy || s.error) return s;
    return (s.claimedAt ?? 0) - (claim.claimedAt ?? 0) > CLAIM_LIFE ? s : claim;
  });
}

/**
 * Combine two copies of a vault. Each item is a last-writer-wins record, so two devices that
 * changed different things both keep their change, whichever order they sync in. `b` is the copy
 * that is already saved.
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
  out.noted = mergeNoted(a.noted, b.noted);
  out.scheduled = mergeScheduled(a.scheduled, b.scheduled, gone);
  out.settings = { ...DEFAULT_SETTINGS, ...(a.settings.t >= b.settings.t ? a.settings : b.settings) };
  out.profiles.sort((x, y) => x.order - y.order);
  out.accounts.sort((x, y) => x.order - y.order);
  out.splits.sort((x, y) => x.order - y.order);
  out.tags.sort((x, y) => x.order - y.order);
  out.automations.sort((x, y) => x.order - y.order);
  return out;
}

/** Fill in anything an older version of the app did not write. */
export function normaliseVault(raw: Partial<Vault>): Vault {
  const base = emptyVault();
  return { ...base, ...raw, v: 1, settings: { ...base.settings, ...raw.settings }, gone: raw.gone ?? {} };
}
