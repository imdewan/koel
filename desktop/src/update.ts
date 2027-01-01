/** Looks for a newer Koel. It only tells: without a certificate from Apple, an app cannot replace itself on a Mac. */

const LATEST = "https://github.com/imdewan/koel/releases/latest";
const EVERY = 6 * 3600_000;

export type Version = { current: string; next?: string };

/** Whether `a` is a later version than `b`. */
export function later(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

export class Updates {
  #tell: (v: Version) => void;
  #timer?: NodeJS.Timeout;
  #from: string;
  #asked = 0;
  now: Version;

  constructor(current: string, tell: (v: Version) => void, from = LATEST) {
    this.now = { current };
    this.#tell = tell;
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

  /** GitHub sends whoever asks for the latest release on to its number. Nothing else is asked or said. */
  async check(): Promise<Version> {
    const res = await fetch(this.#from, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(15_000) });
    const next = /\/tag\/v(\d+\.\d+\.\d+)$/.exec(res.headers.get("location") ?? "")?.[1];
    if (!next) throw new Error("No answer about the newest version.");
    this.#asked = Date.now();
    const before = this.now.next;
    this.now = { current: this.now.current, ...(later(next, this.now.current) ? { next } : {}) };
    if (this.now.next !== before) this.#tell(this.now);
    return this.now;
  }
}
