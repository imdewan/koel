import { eq } from "drizzle-orm";
import type { Db } from "../db/index.ts";

/**
 * A reply can get lost after a message went out, and then the app asks again. Every message carries its
 * own id, so the second request is recognised: it is answered, but nothing is sent.
 */
export type Once = {
  /** `new`: go ahead. `done`: it went out before. `busy`: it is going out right now. `unsure`: an earlier try ended without an answer. */
  begin(id: string): Promise<"new" | "done" | "busy" | "unsure">;
  done(id: string): Promise<void>;
  /** It certainly did not go out, so it may be tried again. */
  undo(id: string): Promise<void>;
};

/** No sending takes longer than this. Whatever was still running then has died, and nobody knows how far it got. */
const LIMIT = 3 * 60_000;
const verdict = (had: { done: boolean | number; at: number }) => (had.done ? "done" : Date.now() - had.at < LIMIT ? "busy" : "unsure");

export function onceIn(db: Db | null): Once {
  if (!db) {
    const seen = new Map<string, { done: boolean; at: number }>();
    return {
      async begin(id) {
        const had = seen.get(id);
        if (had) return verdict(had);
        // The oldest go first: a map keeps the order things were added in.
        if (seen.size >= 5000) seen.delete(seen.keys().next().value!);
        seen.set(id, { done: false, at: Date.now() });
        return "new";
      },
      async done(id) { seen.set(id, { done: true, at: Date.now() }); },
      async undo(id) { seen.delete(id); },
    };
  }
  const { q, t: { sends } } = db;
  return {
    async begin(id) {
      const [mine] = await q.insert(sends).values({ id, done: 0, at: Date.now() }).onConflictDoNothing().returning({ id: sends.id });
      if (mine) return "new";
      const [had] = await q.select().from(sends).where(eq(sends.id, id));
      return had ? verdict(had) : "busy";
    },
    async done(id) { await q.update(sends).set({ done: 1 }).where(eq(sends.id, id)); },
    async undo(id) { await q.delete(sends).where(eq(sends.id, id)); },
  };
}
