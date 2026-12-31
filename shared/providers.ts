import type { Endpoint } from "./types.ts";

export type Provider = {
  id: string;
  name: string;
  domains: string[];
  imap?: Endpoint;
  smtp?: Endpoint;
  /** How people sign in here. `app-password` needs a password made just for Magpie. */
  method: "password" | "app-password" | "oauth" | "bridge";
  oauth?: "google" | "microsoft";
  /** Where to create the app password. */
  link?: string;
  steps?: string[];
  /** What the generated password looks like, to catch someone pasting their normal one. */
  shape?: { pattern: RegExp; hint: string };
  /** The server files its own copy of sent mail, so we must not add a second one. */
  savesSent?: boolean;
  /** Needs a program on this computer, so it only works in the desktop app. */
  desktopOnly?: boolean;
  /** Other servers to try when the first one does not know the account. */
  alt?: { imap: Endpoint; smtp: Endpoint }[];
};

const tls = (host: string, port: number): Endpoint => ({ host, port, security: "tls" });
const starttls = (host: string, port: number): Endpoint => ({ host, port, security: "starttls" });

export const PROVIDERS: Provider[] = [
  {
    id: "gmail",
    name: "Gmail",
    domains: ["gmail.com", "googlemail.com"],
    imap: tls("imap.gmail.com", 993),
    smtp: tls("smtp.gmail.com", 465),
    method: "app-password",
    oauth: "google",
    link: "https://myaccount.google.com/apppasswords",
    steps: [
      "Turn on 2-Step Verification for your Google Account, if it is off.",
      "Open App passwords, type Magpie as the name, and press Create.",
      "Copy the 16 letters Google shows and paste them here.",
    ],
    shape: { pattern: /^[a-z]{16}$/i, hint: "A Google app password is 16 letters. Your normal password will not work here." },
    savesSent: true,
  },
  {
    id: "outlook",
    name: "Outlook",
    domains: ["outlook.com", "hotmail.com", "live.com", "msn.com", "hotmail.co.uk", "outlook.in", "outlook.fr", "outlook.de"],
    imap: tls("outlook.office365.com", 993),
    smtp: starttls("smtp-mail.outlook.com", 587),
    method: "oauth",
    oauth: "microsoft",
    savesSent: true,
  },
  {
    id: "icloud",
    name: "iCloud Mail",
    domains: ["icloud.com", "me.com", "mac.com"],
    imap: tls("imap.mail.me.com", 993),
    smtp: starttls("smtp.mail.me.com", 587),
    method: "app-password",
    link: "https://account.apple.com/account/manage",
    steps: [
      "Open your Apple Account page and choose App-Specific Passwords.",
      "Press the plus button, type Magpie, and create the password.",
      "Paste it here. It looks like abcd-efgh-ijkl-mnop.",
    ],
    shape: { pattern: /^[a-z]{4}-?[a-z]{4}-?[a-z]{4}-?[a-z]{4}$/i, hint: "An app-specific password looks like abcd-efgh-ijkl-mnop." },
  },
  {
    id: "yahoo",
    name: "Yahoo Mail",
    domains: ["yahoo.com", "ymail.com", "rocketmail.com", "yahoo.co.uk", "yahoo.co.in", "yahoo.in", "yahoo.fr", "yahoo.de"],
    imap: tls("imap.mail.yahoo.com", 993),
    smtp: tls("smtp.mail.yahoo.com", 465),
    method: "app-password",
    link: "https://login.yahoo.com/account/security",
    steps: ["Open Account security at Yahoo.", "Choose Generate app password and name it Magpie.", "Paste the password here."],
    savesSent: true,
  },
  {
    id: "aol",
    name: "AOL Mail",
    domains: ["aol.com", "aim.com"],
    imap: tls("imap.aol.com", 993),
    smtp: tls("smtp.aol.com", 465),
    method: "app-password",
    link: "https://login.aol.com/account/security",
    steps: ["Open Account security at AOL.", "Choose Generate app password and name it Magpie.", "Paste the password here."],
    savesSent: true,
  },
  {
    id: "fastmail",
    name: "Fastmail",
    domains: ["fastmail.com", "fastmail.fm", "sent.com"],
    imap: tls("imap.fastmail.com", 993),
    smtp: tls("smtp.fastmail.com", 465),
    method: "app-password",
    link: "https://app.fastmail.com/settings/security/apps",
    steps: ["Open Settings, Privacy & Security, then App passwords.", "Create one with access to Mail.", "Paste it here."],
  },
  {
    id: "proton",
    name: "Proton Mail",
    domains: ["proton.me", "protonmail.com", "pm.me", "protonmail.ch"],
    imap: { host: "127.0.0.1", port: 1143, security: "starttls" },
    smtp: { host: "127.0.0.1", port: 1025, security: "starttls" },
    method: "bridge",
    link: "https://proton.me/mail/bridge",
    steps: [
      "Install Proton Mail Bridge and sign in to it. Bridge needs a paid Proton plan.",
      "In Bridge, open your mailbox details.",
      "Copy the password Bridge shows and paste it here. It is not your Proton password.",
    ],
    savesSent: true,
    desktopOnly: true,
  },
  {
    id: "zoho",
    name: "Zoho Mail",
    domains: ["zoho.com", "zohomail.com", "zohomail.eu", "zohomail.in", "zohomail.com.au", "zohomail.jp", "zohomail.sa", "zoho.eu", "zoho.in"],
    imap: tls("imap.zoho.com", 993),
    smtp: tls("smtp.zoho.com", 465),
    method: "app-password",
    link: "https://accounts.zoho.com/home#security/app_password",
    steps: ["In Zoho Mail, open Settings, Mail Accounts, and tick IMAP Access for your address.", "If you use two-step sign-in, create an app-specific password under Security. Otherwise your normal password works.", "Paste it here."],
    savesSent: true,
  },
  {
    id: "gmx",
    name: "GMX",
    domains: ["gmx.com", "gmx.net", "gmx.de", "gmx.us"],
    imap: tls("imap.gmx.com", 993),
    smtp: starttls("mail.gmx.com", 587),
    method: "password",
    steps: ["Turn on POP3 and IMAP in GMX settings first."],
  },
  {
    id: "yandex",
    name: "Yandex",
    domains: ["yandex.com", "yandex.ru", "ya.ru"],
    imap: tls("imap.yandex.com", 993),
    smtp: tls("smtp.yandex.com", 465),
    method: "app-password",
    link: "https://id.yandex.com/security/app-passwords",
    steps: ["Create an app password for Mail in Yandex ID.", "Paste it here."],
    savesSent: true,
  },
];

/** Mail hosts that serve other people's domains, recognised from the domain's MX records. */
export const MX_HINTS: [RegExp, string][] = [
  [/(^|\.)(google|googlemail)\.com$/i, "gmail"],
  [/\.mail\.protection\.outlook\.com$/i, "outlook"],
  [/\.mx\.microsoft$/i, "outlook"],
  [/\.messagingengine\.com$/i, "fastmail"],
  [/\.mail\.icloud\.com$/i, "icloud"],
  [/\.zoho\.(com|eu|in|com\.au|jp|sa)$/i, "zoho"],
  [/\.protonmail\.ch$/i, "proton"],
  [/\.yahoodns\.net$/i, "yahoo"],
  [/\.yandex\.(net|ru)$/i, "yandex"],
];

/**
 * Zoho keeps each account in one region with servers of its own, and paid organisations are on a second pair.
 * The region shows in the address for personal accounts and in the domain's MX records for everyone else.
 */
function zoho(p: Provider, domain: string, mx: string): Provider {
  const region = (/zoho(?:mail)?\.(com\.au|eu|in|jp|sa)$/i.exec(domain) ?? /\.zoho\.(com\.au|eu|in|jp|sa)$/i.exec(mx))?.[1].toLowerCase() ?? "com";
  const pair = (kind: "" | "pro") => ({ imap: tls(`imap${kind}.zoho.${region}`, 993), smtp: tls(`smtp${kind}.zoho.${region}`, 465) });
  return p.domains.includes(domain) ? { ...p, ...pair("") } : { ...p, ...pair("pro"), alt: [pair("")] };
}

/** A provider's settings for one address. `mx` is the mail host of a domain of one's own, when it is known. */
export const settingsFor = (p: Provider, domain: string, mx = ""): Provider => (p.id === "zoho" ? zoho(p, domain.toLowerCase(), mx) : p);

export function providerForDomain(domain: string): Provider | undefined {
  const d = domain.toLowerCase();
  const p = PROVIDERS.find((x) => x.domains.includes(d));
  return p && settingsFor(p, d);
}

export function providerById(id: string): Provider | undefined {
  return PROVIDERS.find((p) => p.id === id);
}
