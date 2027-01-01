/** The local cache. Everything written here is encrypted first, apart from what sign-in itself needs. */

const NAME = "koel";
const STORES = ["meta", "index", "bodies"] as const;
export type StoreName = (typeof STORES)[number];

let opening: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => {
      for (const name of STORES) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => {
        req.result.close();
        opening = null;
      };
      resolve(req.result);
    };
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

const result = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const finished = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });

export async function get<T>(store: StoreName, key: string): Promise<T | undefined> {
  return result((await database()).transaction(store).objectStore(store).get(key)) as Promise<T | undefined>;
}

export async function getMany<T>(store: StoreName, keys: string[]): Promise<(T | undefined)[]> {
  const os = (await database()).transaction(store).objectStore(store);
  return Promise.all(keys.map((k) => result(os.get(k)) as Promise<T | undefined>));
}

/** Hands over everything in a store, piece by piece, so that a lot of it does not arrive as one lump. All of it is from the same moment. */
export async function each<T>(store: StoreName, take: (key: string, value: T) => Promise<void>): Promise<void> {
  const os = (await database()).transaction(store).objectStore(store);
  const all = await result(os.getAllKeys());
  await Promise.all(all.map(async (k) => take(String(k), (await result(os.get(k))) as T)));
}

/** Write several records together: either all of them land or none do. */
export async function putMany(store: StoreName, items: [string, unknown][]): Promise<void> {
  const tx = (await database()).transaction(store, "readwrite", { durability: "relaxed" });
  const os = tx.objectStore(store);
  for (const [k, v] of items) {
    if (v === undefined) os.delete(k);
    else os.put(v, k);
  }
  return finished(tx);
}

export const put = (store: StoreName, key: string, value: unknown): Promise<void> => putMany(store, [[key, value]]);
export const del = (store: StoreName, key: string): Promise<void> => putMany(store, [[key, undefined]]);

/** Which of these are there. Asks for nothing else, however much is stored. */
export async function among(store: StoreName, wanted: string[]): Promise<string[]> {
  const os = (await database()).transaction(store).objectStore(store);
  const found = await Promise.all(wanted.map((k) => result(os.getKey(k))));
  return wanted.filter((_, i) => found[i] !== undefined);
}

export async function keys(store: StoreName): Promise<string[]> {
  return (await result((await database()).transaction(store).objectStore(store).getAllKeys())).map(String);
}

export async function clear(...stores: StoreName[]): Promise<void> {
  const tx = (await database()).transaction(stores, "readwrite");
  for (const s of stores) tx.objectStore(s).clear();
  return finished(tx);
}
