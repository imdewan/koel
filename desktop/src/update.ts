import { later } from "./later.ts";
import type { Starter } from "./starter.ts";

/**
 * Looks for a newer Koel. A small update is fetched right away and used from the next start. If there is none for this
 * app, it only tells: without a certificate from Apple, an app cannot replace itself on a Mac.
 */
const LATEST = "https://github.com/imdewan/koel/releases/latest";
const FILE = "Koel-update.bin";
const EVERY = 6 * 3600_000;
const MOST = 60 * 1024 * 1024;

export type Version = { current: string; /** A newer version. */ next?: string; /** It is here already, and only needs a new start. */ ready?: boolean };

export class Updates {
  #tell: (v: Version) => void;
  #timer?: NodeJS.Timeout;
  #from: string;
  #starter?: Pick<Starter, "has" | "put">;
  #asked = 0;
  #failed = 0;
  #busy?: Promise<Version>;
  now: Version;

  constructor(current: string, tell: (v: Version) => void, starter?: Pick<Starter, "has" | "put">, from = LATEST) {
    this.now = { current };
    this.#tell = tell;
    this.#starter = starter;
    this.#from = from;
  }

  start(): void {
    this.#timer = setInterval(() => void this.check().catch(() => {}), EVERY);
    setTimeout(() => void this.check().catch(() => {}), 4000);
  }
  stop(): void {
    clearInterval(this.#timer);
  }
  /** After sleep or time without a connection, when a regular check may have been missed. */
  again(): void {
    if (Date.now() - this.#asked > EVERY) void this.check().catch(() => {});
  }

  check(): Promise<Version> {
    return (this.#busy ??= this.#check().finally(() => { this.#busy = undefined; }));
  }

  /** GitHub sends whoever asks for the latest release on to its number. Nothing else is asked or said. */
  async #check(): Promise<Version> {
    const res = await fetch(this.#from, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(15_000) });
    const next = /\/tag\/v(\d+\.\d+\.\d+)$/.exec(res.headers.get("location") ?? "")?.[1];
    if (!next) throw new Error("No answer about the newest version.");
    const { current } = this.now;
    const ready = later(next, current) && (await this.#fetch(next));
    this.#asked = Date.now();
    const before = JSON.stringify(this.now);
    this.now = { current, ...(later(next, current) ? { next, ...(ready ? { ready } : {}) } : {}) };
    if (JSON.stringify(this.now) !== before) this.#tell(this.now);
    return this.now;
  }

  /** Whether that version is here now. If not, it has to be installed by hand. */
  async #fetch(version: string): Promise<boolean> {
    if (!this.#starter) return false;
    const has = this.#starter.has(version);
    if (has) return has === "ready";
    let data: Buffer;
    try {
      const res = await fetch(`${this.#from.replace(/\/latest$/, "")}/download/v${version}/${FILE}`, { signal: AbortSignal.timeout(300_000) });
      if (res.status === 404) return false;
      if (!res.ok || !res.body) throw new Error(`GitHub answered ${res.status}.`);
      const parts: Uint8Array[] = [];
      let size = 0;
      for await (const part of res.body) {
        if ((size += part.length) > MOST) throw new Error("The update is far too large.");
        parts.push(part);
      }
      data = Buffer.concat(parts);
    } catch (err) {
      // A bad connection is no reason to send people to the download page, unless it stays bad.
      if (++this.#failed < 3) throw err;
      return false;
    }
    this.#failed = 0;
    // A file that Koel did not sign is refused here, and nobody is told that there is anything to get.
    return this.#starter.put(data, version) === "ready";
  }
}
