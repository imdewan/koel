import type { ImapFlow } from "imapflow";
import type { MailAccess } from "../../shared/types.ts";
import { MailError } from "../../server/mail/errors.ts";
import { createClient } from "../../server/mail/pool.ts";

/** One quiet connection per account that the mail server speaks into the moment something changes. */

type Watched = { id: string; access: MailAccess; key: string; client?: ImapFlow; retry?: NodeJS.Timeout; tries: number; over: boolean };
const WAITS = [3, 10, 30, 120, 300];

export class Watcher {
  #all = new Map<string, Watched>();
  #soon = new Map<string, NodeJS.Timeout>();
  #tell: (id: string) => void;

  constructor(tell: (id: string) => void) {
    this.#tell = tell;
  }

  set(accounts: { id: string; access: MailAccess }[]): void {
    const wanted = new Map(accounts.map((a) => [a.id, { ...a, key: JSON.stringify(a.access) }]));
    for (const [id, w] of this.#all) if (wanted.get(id)?.key !== w.key) this.#end(w);
    for (const [id, a] of wanted) {
      if (this.#all.has(id)) continue;
      const w: Watched = { ...a, tries: 0, over: false };
      this.#all.set(id, w);
      void this.#open(w);
    }
  }

  /** The computer woke up or changed network: old connections look alive but are not. */
  restart(): void {
    const now = [...this.#all.values()].map(({ id, access }) => ({ id, access }));
    this.set([]);
    this.set(now);
  }

  get connected(): number {
    return [...this.#all.values()].filter((w) => w.client?.usable).length;
  }

  #end(w: Watched): void {
    w.over = true;
    clearTimeout(w.retry);
    w.client?.close();
    if (this.#all.get(w.id) === w) this.#all.delete(w.id);
  }

  async #open(w: Watched): Promise<void> {
    try {
      const client = await createClient(w.access, { autoIdle: true });
      if (w.over) return client.close();
      w.client = client;
      const changed = () => this.#changed(w.id);
      client.on("exists", changed);
      client.on("expunge", changed);
      client.on("flags", changed);
      client.on("close", () => this.#again(w));
      await client.mailboxOpen("INBOX", { readOnly: true });
      // Whatever arrived while there was no connection.
      if (w.tries) this.#changed(w.id);
      w.tries = 0;
    } catch (err) {
      // A wrong password will not get better by asking again. The app shows it, and sends new details once fixed.
      if (err instanceof MailError && err.code === "auth") return;
      w.client?.close();
      this.#again(w);
    }
  }

  #again(w: Watched): void {
    if (w.over) return;
    clearTimeout(w.retry);
    w.retry = setTimeout(() => void this.#open(w), WAITS[Math.min(w.tries++, WAITS.length - 1)] * 1000);
  }

  #changed(id: string): void {
    clearTimeout(this.#soon.get(id));
    this.#soon.set(id, setTimeout(() => this.#tell(id), 250));
  }
}
