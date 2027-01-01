/** A browser's database, in memory, with just what Koel uses of it. */
const stores = new Map<string, Map<string, unknown>>();
export const disk = (name: string): Map<string, unknown> => stores.get(name) ?? (stores.set(name, new Map()), stores.get(name)!);

type Ask = { result?: unknown; onsuccess?: () => void; onerror?: () => void };
const answer = (work: () => unknown): Ask => {
  const ask: Ask = {};
  setImmediate(() => {
    ask.result = work();
    ask.onsuccess?.();
  });
  return ask;
};

/** Changes of one transaction land together, when it is over. */
function transaction(_names: string | string[], mode = "readonly") {
  const later: (() => void)[] = [];
  const tx: { oncomplete?: () => void; objectStore(name: string): unknown } = {
    objectStore: (name) => {
      const s = disk(name);
      return {
        get: (k: string) => answer(() => s.get(k)),
        getKey: (k: string) => answer(() => (s.has(k) ? k : undefined)),
        getAll: () => answer(() => [...s.keys()].sort().map((k) => s.get(k))),
        getAllKeys: () => answer(() => [...s.keys()].sort()),
        put: (v: unknown, k: string) => later.push(() => s.set(k, v)),
        delete: (k: string) => later.push(() => s.delete(k)),
        clear: () => later.push(() => s.clear()),
      };
    },
  };
  if (mode === "readwrite") setTimeout(() => { for (const f of later) f(); tx.oncomplete?.(); }, 2);
  return tx;
}

export function install(): void {
  const names = { contains: (n: string) => stores.has(n) };
  const db = { objectStoreNames: names, createObjectStore: disk, transaction, close() {} };
  const kept = new Map<string, string>();
  Object.assign(globalThis, {
    indexedDB: {
      open: () => {
        const ask: Ask & { onupgradeneeded?: () => void } = { result: db };
        setImmediate(() => { ask.onupgradeneeded?.(); ask.onsuccess?.(); });
        return ask;
      },
    },
  });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) } });
}
