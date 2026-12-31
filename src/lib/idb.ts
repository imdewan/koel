/** The local cache. Everything written here is encrypted first, apart from what sign-in itself needs. */

const NAME = "magpie";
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

export async function entries<T>(store: StoreName): Promise<[string, T][]> {
  const os = (await database()).transaction(store).objectStore(store);
  const [keys, values] = await Promise.all([result(os.getAllKeys()), result(os.getAll())]);
  return keys.map((k, i) => [String(k), values[i] as T]);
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

export async function keys(store: StoreName): Promise<string[]> {
  return (await result((await database()).transaction(store).objectStore(store).getAllKeys())).map(String);
}

export async function clear(...stores: StoreName[]): Promise<void> {
  const tx = (await database()).transaction(stores, "readwrite");
  for (const s of stores) tx.objectStore(s).clear();
  return finished(tx);
}
