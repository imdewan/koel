/// <reference types="vite/client" />

type KoelVersion = { current: string; /** A newer version. */ next?: string; /** It was fetched already, and runs from the next start. */ ready?: boolean };

/** What the desktop shell adds. Absent on the web. */
interface KoelDesktop {
  platform: string;
  focus(): void;
  setBadge(count: number): void;
  setTheme(theme: "light" | "dark"): void;
  /** The mail server reported new mail for these accounts. */
  onMail(fn: (accountId: string) => void): () => void;
  /** A Google or Microsoft sign-in finished in the browser. */
  onSignIn(fn: (result: unknown) => void): () => void;
  onCommand(fn: (command: string, value?: string) => void): () => void;
  /** Accounts to watch for new mail. Sent again whenever they change. */
  watch(accounts: { id: string; access: unknown }[]): void;
  touchId: {
    available(): Promise<boolean>;
    enabled(): Promise<boolean>;
    enable(secret: string): Promise<boolean>;
    disable(): Promise<void>;
    unlock(): Promise<string | null>;
  };
  getSyncServer(): Promise<string>;
  setSyncServer(url: string): Promise<{ ok: boolean; error?: string }>;
  openExternal(url: string): void;
  /** Hand an attachment to the program that normally opens it. */
  openFile(name: string, type: string, data: ArrayBuffer): Promise<void>;
  /** There is a connection again, so those to the mail servers should be made anew. */
  backOnline(): void;
  /** Which Koel this is, and the newer one if there is one. */
  version: { get(): Promise<KoelVersion>; check(): Promise<KoelVersion>; download(): void; /** Starts Koel again in the version that is ready. */ restart(): void; /** The page is up. Without this, an update is undone. */ works(): void; onChange(fn: (v: KoelVersion) => void): () => void };
  /** Whether links to an email address open here. */
  mailLinks: { get(): Promise<boolean>; set(): Promise<boolean> };
  loginItem: { get(): Promise<boolean>; set(on: boolean): Promise<void> };
}

interface Window {
  koel?: KoelDesktop;
}

declare module "pdfjs-dist/legacy/build/pdf.min.mjs" {
  export * from "pdfjs-dist";
}
