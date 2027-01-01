/** What `loader.ts` offers to the version it has started. Apart from it, so that the website's build can read this without Electron. */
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
