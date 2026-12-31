import { useSyncExternalStore } from "react";

/** A value that components can watch. Small on purpose: the whole app runs on this. */
export type Store<T> = {
  get(): T;
  set(next: Partial<T> | ((prev: T) => Partial<T>)): void;
  subscribe(fn: () => void): () => void;
};

export function createStore<T extends object>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      const patch = typeof next === "function" ? next(value) : next;
      let changed = false;
      for (const key in patch) if (!Object.is(patch[key], value[key])) changed = true;
      if (!changed) return;
      value = { ...value, ...patch };
      for (const fn of [...listeners]) fn();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export function useStore<T extends object, U>(store: Store<T>, pick: (value: T) => U): U {
  return useSyncExternalStore(store.subscribe, () => pick(store.get()));
}
