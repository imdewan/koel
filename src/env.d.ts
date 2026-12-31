/// <reference types="vite/client" />

/** What the desktop shell adds. Absent on the web. */
interface MagpieDesktop {
  platform: string;
  focus(): void;
  setBadge(count: number): void;
  setTheme(theme: "system" | "light" | "dark"): void;
  /** The mail server reported new mail for these accounts. */
  onMail(fn: (accountId: string) => void): () => void;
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
  loginItem: { get(): Promise<boolean>; set(on: boolean): Promise<void> };
}

interface Window {
  magpie?: MagpieDesktop;
}
