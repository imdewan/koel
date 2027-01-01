import { createRequire } from "node:module";
import { join } from "node:path";
import { app } from "electron";
import { LEVEL, publicKey } from "./pack.ts";
import { Shelf } from "./shelf.ts";

/**
 * The first thing that runs, and the part a small update cannot change. It starts the newest version of Koel that it
 * can trust: one that was fetched and signed, or the one that was installed. It holds the key that tells them apart.
 */
export type Starter = {
  level: number;
  /** What was installed, and what is running now. */
  installed: string;
  running: string;
  /** Where the installed files are. */
  home: string;
  has(version: string): "ready" | "bad" | null;
  put(data: Buffer, version: string): "ready" | "full";
  /** This version is up and can be used. */
  good(): void;
  /** This version does not work. Starts the one before it, and says whether it does: the installed version has none before it. */
  failed(why: string): boolean;
  /** Ends the app and starts it again, if `quiet` without a window. */
  restart(quiet: boolean): void;
};

/** The public half of the update key, filled in by the build. */
declare const UPDATE_PUB: string;

app.setName("Koel");
app.setPath("userData", process.env.KOEL_DIR ?? join(app.getPath("appData"), "Koel"));

// A second Koel hands over to the first before anything is counted or started.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  const installed = app.getVersion();
  const shelf = new Shelf(join(app.getPath("userData"), "updates"), publicKey(UPDATE_PUB), installed);
  let found: { version: string; dir: string } | null = null;
  try {
    found = shelf.pick();
    if (found) shelf.begun(found.version);
  } catch (err) {
    // A full or locked disk. The installed version needs none of this.
    console.error("updates:", (err as Error).message);
    found = null;
  }

  const again = (quiet: boolean) => {
    const args = process.argv.slice(1).filter((a) => a !== "--quiet" && !/^mailto:/i.test(a));
    // An AppImage runs from a place that is gone once it ends.
    app.relaunch({ args: quiet ? [...args, "--quiet"] : args, ...(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : {}) });
  };
  let up = !found;
  const starter: Starter = {
    level: LEVEL,
    installed,
    running: found?.version ?? installed,
    home: __dirname,
    has: (version) => shelf.has(version),
    put: (data, version) => shelf.put(data, version),
    good() {
      if (up) return;
      up = true;
      process.off("uncaughtException", broke);
      shelf.good(found!.version);
    },
    failed(why) {
      if (up) return false;
      up = true;
      console.error(`Koel ${found!.version} did not start: ${why}`);
      shelf.bad(found!.version);
      again(process.argv.includes("--quiet"));
      app.exit(0);
      return true;
    },
    restart(quiet) {
      again(quiet);
      app.quit();
    },
  };
  const broke = (err: Error) => void starter.failed(err.stack ?? err.message);
  if (found) process.on("uncaughtException", broke);
  (globalThis as unknown as { koelStarter: Starter }).koelStarter = starter;
  try {
    createRequire(__filename)(join(found?.dir ?? __dirname, "main.cjs"));
  } catch (err) {
    if (!found) throw err;
    broke(err as Error);
  }
}
