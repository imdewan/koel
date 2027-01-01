import type { Endpoint } from "./types.ts";

export type Provider = {
  id: string;
  name: string;
  domains: string[];
  imap?: Endpoint;
  smtp?: Endpoint;
  /** How people sign in here. `app-password` needs a password made just for Koel. */
  method: "password" | "app-password" | "oauth" | "bridge";
  oauth?: "google" | "microsoft";
  /** What the generated password looks like, to catch someone pasting their normal one. */
  shape?: { pattern: RegExp; hint: string };
  /** The server files its own copy of sent mail, so we must not add a second one. */
  savesSent?: boolean;
  /** Needs a program on the computer Koel runs on, so a Koel on the web cannot reach it. */
  nearby?: boolean;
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
    shape: { pattern: /^[a-z]{4}-?[a-z]{4}-?[a-z]{4}-?[a-z]{4}$/i, hint: "An app-specific password looks like abcd-efgh-ijkl-mnop." },
  },
  {
    id: "yahoo",
    name: "Yahoo Mail",
    domains: ["yahoo.com", "ymail.com", "rocketmail.com", "yahoo.co.uk", "yahoo.co.in", "yahoo.in", "yahoo.fr", "yahoo.de"],
    imap: tls("imap.mail.yahoo.com", 993),
    smtp: tls("smtp.mail.yahoo.com", 465),
    method: "app-password",
    savesSent: true,
  },
  {
    id: "aol",
    name: "AOL Mail",
    domains: ["aol.com", "aim.com"],
    imap: tls("imap.aol.com", 993),
    smtp: tls("smtp.aol.com", 465),
    method: "app-password",
    savesSent: true,
  },
  {
    id: "fastmail",
    name: "Fastmail",
    domains: ["fastmail.com", "fastmail.fm", "sent.com"],
    imap: tls("imap.fastmail.com", 993),
    smtp: tls("smtp.fastmail.com", 465),
    method: "app-password",
  },
  {
    id: "proton",
    name: "Proton Mail",
    domains: ["proton.me", "protonmail.com", "pm.me", "protonmail.ch"],
    imap: { host: "127.0.0.1", port: 1143, security: "starttls" },
    smtp: { host: "127.0.0.1", port: 1025, security: "starttls" },
    method: "bridge",
    savesSent: true,
    nearby: true,
  },
  {
    id: "zoho",
    name: "Zoho Mail",
    domains: ["zoho.com", "zohomail.com", "zohomail.eu", "zohomail.in", "zohomail.com.au", "zohomail.jp", "zohomail.sa", "zoho.eu", "zoho.in"],
    imap: tls("imap.zoho.com", 993),
    smtp: tls("smtp.zoho.com", 465),
    method: "app-password",
    savesSent: true,
  },
  {
    id: "gmx",
    name: "GMX",
    domains: ["gmx.com", "gmx.net", "gmx.de", "gmx.us"],
    imap: tls("imap.gmx.com", 993),
    smtp: starttls("mail.gmx.com", 587),
    method: "password",
  },
  {
    id: "yandex",
    name: "Yandex",
    domains: ["yandex.com", "yandex.ru", "ya.ru"],
    imap: tls("imap.yandex.com", 993),
    smtp: tls("smtp.yandex.com", 465),
    method: "app-password",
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

/** Microsoft sends mail for work and school addresses through a server of its own. */
const outlook = (p: Provider, domain: string): Provider => (p.domains.includes(domain) ? p : { ...p, smtp: starttls("smtp.office365.com", 587) });

/** A provider's settings for one address. `mx` is the mail host of a domain of one's own, when it is known. */
export const settingsFor = (p: Provider, domain: string, mx = ""): Provider => (p.id === "zoho" ? zoho(p, domain.toLowerCase(), mx) : p.id === "outlook" ? outlook(p, domain.toLowerCase()) : p);

export function providerForDomain(domain: string): Provider | undefined {
  const d = domain.toLowerCase();
  const p = PROVIDERS.find((x) => x.domains.includes(d));
  return p && settingsFor(p, d);
}

export function providerById(id: string): Provider | undefined {
  return PROVIDERS.find((p) => p.id === id);
}
