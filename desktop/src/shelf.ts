import type { KeyObject } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { hashOf, LEVEL, readSheet, unpack, VERSION_LIKE } from "./pack.ts";
import { later } from "./later.ts";

/** How often a version may fail to come up before the one before it is used again. */
const TRIES = 3;
type State = { tries: Record<string, number>; bad: string[] };

/** The small updates on this computer. Each has a folder of its own, and is checked in full before it is started. */
export class Shelf {
  #dir: string;
  #key: KeyObject;
  #builtIn: string;

  constructor(dir: string, key: KeyObject, builtIn: string) {
    this.#dir = dir;
    this.#key = key;
    this.#builtIn = builtIn;
  }

  #state(): State {
    try {
      const s = JSON.parse(readFileSync(join(this.#dir, "state.json"), "utf8")) as State;
      return { tries: { ...s.tries }, bad: [...s.bad] };
    } catch {
      return { tries: {}, bad: [] };
    }
  }
  #write(change: (s: State) => void): void {
    const s = this.#state();
    change(s);
    // Versions that came with a full install in the meantime need no record.
    s.bad = [...new Set(s.bad)].filter((v) => later(v, this.#builtIn));
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(this.#dir, "state.new"), JSON.stringify(s), { mode: 0o600 });
    renameSync(join(this.#dir, "state.new"), join(this.#dir, "state.json"));
  }
  #versions(): string[] {
    try {
      return readdirSync(this.#dir).filter((n) => VERSION_LIKE.test(n)).sort((a, b) => (later(a, b) ? -1 : 1));
    } catch {
      return [];
    }
  }
  #drop = (name: string) => rmSync(join(this.#dir, name), { recursive: true, force: true });

  /** Every file is there and is what Koel signed. */
  #whole(version: string): boolean {
    const dir = join(this.#dir, version);
    try {
      const sheet = readSheet(readFileSync(join(dir, "sheet.json")), readFileSync(join(dir, "sheet.sig")), this.#key);
      return sheet.version === version && sheet.level <= LEVEL && sheet.files.every((f) => hashOf(readFileSync(join(dir, "app", f.path))) === f.hash);
    } catch {
      return false;
    }
  }

  /** The newest version that can be trusted to start, or null for the one that was installed. */
  pick(): { version: string; dir: string } | null {
    for (const version of this.#versions()) {
      const { tries, bad } = this.#state();
      if (!later(version, this.#builtIn)) this.#drop(version);
      else if (bad.includes(version)) continue;
      else if ((tries[version] ?? 0) >= TRIES) this.bad(version);
      else if (this.#whole(version)) return { version, dir: join(this.#dir, version, "app") };
      // Damaged on the disk, which says nothing about the version. It can be fetched again.
      else this.#drop(version);
    }
    return null;
  }

  /** About to start. Counted until the app says that it is up. */
  begun(version: string): void {
    this.#write((s) => { s.tries[version] = (s.tries[version] ?? 0) + 1; });
  }
  good(version: string): void {
    this.#write((s) => { s.tries = {}; });
    // The one before stays, in case this one stops working later.
    for (const old of this.#versions().filter((v) => later(version, v)).slice(1)) this.#drop(old);
  }
  bad(version: string): void {
    this.#write((s) => { delete s.tries[version]; s.bad.push(version); });
    this.#drop(version);
  }

  has(version: string): "ready" | "bad" | null {
    if (this.#state().bad.includes(version)) return "bad";
    return this.#versions().includes(version) && this.#whole(version) ? "ready" : null;
  }

  /** Checks a download and puts it away for the next start. `full`: it needs more than a small update can bring. */
  put(data: Buffer, version: string): "ready" | "full" {
    const { sheet, text, signature, files } = unpack(data, this.#key);
    if (sheet.version !== version) throw new Error("This update is for another version.");
    if (sheet.level > LEVEL) return "full";
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    this.#drop("new");
    const dir = join(this.#dir, "new");
    for (const [path, part] of files) {
      const to = join(dir, "app", path);
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
      writeFileSync(to, part, { mode: 0o600 });
    }
    writeFileSync(join(dir, "sheet.json"), text, { mode: 0o600 });
    writeFileSync(join(dir, "sheet.sig"), signature, { mode: 0o600 });
    this.#drop(version);
    // All of it or nothing, also when the computer goes off in between.
    renameSync(dir, join(this.#dir, version));
    return "ready";
  }
}
