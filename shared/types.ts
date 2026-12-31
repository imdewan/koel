/** Everything the app, the server and the desktop shell agree on. */

export type Id = string;

export type Endpoint = {
  host: string;
  port: number;
  /** tls: encrypted from the first byte. starttls: upgraded before login. none: local bridges only. */
  security: "tls" | "starttls" | "none";
};

export type Credentials =
  | { type: "password"; user: string; pass: string }
  | {
      type: "oauth";
      provider: "google" | "microsoft";
      user: string;
      refresh: string;
      /** Which registered app the sign-in was made with. Only that one can renew it. */
      client?: string;
      access?: string;
      expires?: number;
    };

/** What the mail engine needs to reach a mailbox. Sent per request, never stored in the clear. */
export type MailAccess = { imap: Endpoint; smtp: Endpoint; auth: Credentials };

export type Account = MailAccess & {
  id: Id;
  profileId: Id;
  email: string;
  name: string;
  provider: string;
  signature?: string;
  /** A small picture as a data address, from the service this account belongs to. */
  picture?: string;
  order: number;
  t: number;
};

/** Quiet enough to sit in a black and white app, and dark enough to carry a white letter. */
export const LOOK_COLORS = { clay: "#b0563a", amber: "#96691a", moss: "#5b7a3a", teal: "#2c7a72", blue: "#3d6bab", violet: "#7760b0", rose: "#ad4d71" } as const;
export type LookColor = keyof typeof LOOK_COLORS;
export const LOOK_ICONS = ["work", "home", "office", "school", "code", "design", "shop", "money", "travel", "food", "music", "camera", "games", "heart", "nature", "star"] as const;
export type LookIcon = (typeof LOOK_ICONS)[number];

export type Profile = {
  id: Id;
  name: string;
  /** Seed for the profile's dithered tile. */
  seed: number;
  /** What its picture is. Without this, the dithered tile. */
  look?: "pixels" | "letter" | "icon" | "photo";
  icon?: LookIcon;
  /** For everything but a photo. Without this, black and white. */
  color?: LookColor;
  /** The account whose photo it wears. */
  photo?: Id;
  order: number;
  /** Quiet hours: no notifications between these minutes of the day. */
  quiet?: { from: number; to: number; weekends: boolean };
  t: number;
};

export type Snippet = { id: Id; name: string; subject?: string; body: string; t: number };

/** A custom tab across the top of the inbox. `query` uses the search syntax. */
export type Split = { id: Id; profileId: Id | null; name: string; query: string; order: number; t: number };

export type Reminder = {
  id: Id;
  accountId: Id;
  /** Message-ID of the newest message when the reminder was set. */
  mid: string;
  subject: string;
  until: number;
  /** Only bring the conversation back if nobody has replied. */
  ifNoReply: boolean;
  t: number;
};

export type Address = { name: string; email: string };

export type OutgoingAttachment = { name: string; type: string; size: number; data: string };

export type Outgoing = {
  from: Address;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  html: string;
  text: string;
  inReplyTo?: string;
  references?: string[];
  messageId?: string;
  attachments: OutgoingAttachment[];
};

export type Scheduled = {
  id: Id;
  accountId: Id;
  sendAt: number;
  message: Outgoing;
  /** One device claims the send first, so it can never go out twice. */
  claimedBy?: string;
  claimedAt?: number;
  error?: string;
  t: number;
};

/** Always (or never) treat a sender as important. */
export type SenderRule = { id: string; cat: Category; t: number };

export type Settings = {
  undoSeconds: number;
  images: "load" | "ask";
  autoAdvance: "next" | "list";
  autoLockMinutes: number;
  notifications: boolean;
  density: "comfortable" | "compact";
  historyDays: number;
  /** Koel is dark unless someone turns this on. The system setting is not followed. */
  light: boolean;
  t: number;
  /** Look up pictures for the people who write. */
  pictures: boolean;
  /** AI help sends the text of a message to Google's Gemini, so it waits for a yes. */
  ai: "ask" | "on" | "off";
  /** The person's own Gemini key, used instead of the server's. */
  aiKey: string;
};

export type Vault = {
  v: 1;
  profiles: Profile[];
  accounts: Account[];
  snippets: Snippet[];
  splits: Split[];
  reminders: Reminder[];
  scheduled: Scheduled[];
  rules: SenderRule[];
  settings: Settings;
  /** Deleted ids and when, so a merge never brings them back. */
  gone: Record<string, number>;
};

export type Role = "inbox" | "archive" | "all" | "sent" | "drafts" | "trash" | "junk";
export type Category = "important" | "other" | "news";

export type Folder = { path: string; name: string; role?: Role };

/** One message as the list needs it. Kept small: tens of thousands of these live in memory. */
export type Header = {
  uid: number;
  mid: string;
  thrid?: string;
  refs: string[];
  from: Address;
  to: Address[];
  cc: Address[];
  replyTo?: Address[];
  subject: string;
  date: number;
  seen: boolean;
  starred: boolean;
  answered: boolean;
  draft: boolean;
  snippet: string;
  files: number;
  cat: Category;
  unsub?: { http?: string; mail?: string; oneClick: boolean };
  /** What the mail provider found when it checked that this came from the domain it names. */
  auth?: "pass" | "fail";
  size: number;
};

/** A logo that an authority has confirmed belongs to the owner of a domain. */
export type Mark = { src: string; owner: string; by: string; trademark: boolean };

export type FolderState = {
  validity: string;
  /** Highest and lowest UID held locally. */
  hi: number;
  lo: number;
  modseq?: string;
  count: number;
};

export type SyncRequest = { path: string; state?: FolderState; limit: number };

export type SyncResult = {
  path: string;
  /** True when the server's UIDs changed meaning and the local copy must be dropped. */
  reset: boolean;
  state: FolderState;
  added: Header[];
  flags: [uid: number, seen: 0 | 1, starred: 0 | 1, answered: 0 | 1][];
  /** Every UID still in the window, as ranges. Present only when something may have left. */
  present?: [number, number][];
  error?: string;
};

export type AttachmentInfo = {
  part: string;
  name: string;
  type: string;
  size: number;
  cid?: string;
  inline: boolean;
};

export type Body = {
  uid: number;
  html?: string;
  text?: string;
  attachments: AttachmentInfo[];
};

export type MailOp =
  | { op: "move"; path: string; uids: number[]; to: Role | string }
  | { op: "flag"; path: string; uids: number[]; add?: string[]; remove?: string[] }
  | { op: "delete"; path: string; uids: number[] };

export type MailOpResult = { ok: boolean; to?: string; uidMap?: [number, number][]; error?: string };

export type AgentScope = "read" | "organize" | "draft" | "send";

export type Agent = {
  id: Id;
  name: string;
  scopes: AgentScope[];
  /** Profiles this agent may see. Empty means every profile. */
  profiles: Id[];
  createdAt: number;
  lastUsed: number | null;
  via: "key" | "oauth";
};

export type AgentEvent = { id: number; agentId: Id; agentName: string; at: number; tool: string; summary: string; ok: boolean };

export type Config = {
  version: string;
  mode: "web" | "desktop";
  /** Whether this server can hold encrypted vaults, so sign-in works on every device. */
  sync: boolean;
  /** Desktop only: the server that keeps this login in sync, if there is one. */
  syncServer?: string;
  /** Which providers can add an email account by signing in. */
  oauth: { google: boolean; microsoft: boolean };
  /** Whether the master login itself can start with a Google account. */
  googleLogin: boolean;
  /** Whether a new login is confirmed with a code from an email. It also lets someone who lost both keys start over. */
  codes?: boolean;
  maxAttachmentBytes: number;
  /** Whether this server has a Gemini key to share. */
  ai: boolean;
  mcp: string;
  /** Whether this server may reach programs on its own computer, such as Proton's Bridge. */
  nearby: boolean;
  /** Desktop only: how a local agent starts the bundled stdio bridge. */
  bridge?: { command: string; args: string[]; env: Record<string, string> };
};

export const DEFAULT_SETTINGS: Settings = {
  undoSeconds: 10,
  images: "load",
  autoAdvance: "next",
  autoLockMinutes: 0,
  notifications: true,
  density: "comfortable",
  historyDays: 90,
  light: false,
  pictures: true,
  ai: "ask",
  aiKey: "",
  t: 0,
};

export function emptyVault(): Vault {
  return {
    v: 1,
    profiles: [],
    accounts: [],
    snippets: [],
    splits: [],
    reminders: [],
    scheduled: [],
    rules: [],
    settings: { ...DEFAULT_SETTINGS },
    gone: {},
  };
}

export function newId(prefix = ""): Id {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  let out = "";
  for (const b of bytes) out += (b % 36).toString(36);
  return prefix + out;
}

/* AI help */

export type AiJob = "summary" | "answer" | "find" | "write" | "rewrite";
export type AiSummary = { summary: string; asks: { what: string; by: string }[] };
/** `sources` counts from 1, in the order the mails were sent. */
export type AiAnswer = { answer: string; sources: number[] };
export type AiFind = { words: string[]; from: string; after: string; before: string };
/** One line of the answer as it arrives. */
export type AiLine = { model: string } | { text: string } | { data: AiSummary | AiAnswer | AiFind } | { done: true } | { error: string };
