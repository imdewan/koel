import { resolveMx } from "node:dns/promises";
import { MX_HINTS, providerById, providerForDomain, type Provider, settingsFor } from "../../shared/providers.ts";
import type { Endpoint } from "../../shared/types.ts";

export type Discovery = {
  provider: string;
  name: string;
  imap?: Endpoint;
  smtp?: Endpoint;
  user: "email" | "local";
  method: Provider["method"];
  /** False when the settings are a guess the person should check. */
  sure: boolean;
  alt?: Provider["alt"];
};

function fromProvider(p: Provider): Discovery {
  return { provider: p.id, name: p.name, imap: p.imap, smtp: p.smtp, user: "email", method: p.method, sure: true, ...(p.alt ? { alt: p.alt } : {}) };
}

const tag = (xml: string, name: string) => new RegExp(`<${name}>\\s*([^<]+?)\\s*</${name}>`, "i").exec(xml)?.[1];

function parseServer(xml: string, kind: "incomingServer" | "outgoingServer", type: "imap" | "smtp"): { ep: Endpoint; user: string } | undefined {
  const blocks = [...xml.matchAll(new RegExp(`<${kind}\\s+type="${type}">([\\s\\S]*?)</${kind}>`, "gi"))].map((m) => m[1]);
  const all = blocks.flatMap((b) => {
    const host = tag(b, "hostname");
    const port = Number(tag(b, "port"));
    const socket = tag(b, "socketType")?.toUpperCase();
    if (!host || !port || (socket !== "SSL" && socket !== "STARTTLS")) return [];
    return [{ ep: { host, port, security: socket === "SSL" ? ("tls" as const) : ("starttls" as const) }, user: tag(b, "username") ?? "" }];
  });
  return all.find((s) => s.ep.security === "tls") ?? all[0];
}

/** Mozilla keeps a public directory of mail settings. Only the domain is sent, never the address. */
async function directory(domain: string): Promise<Discovery | undefined> {
  try {
    const res = await fetch(`https://autoconfig.thunderbird.net/v1.1/${encodeURIComponent(domain)}`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return undefined;
    const xml = (await res.text()).slice(0, 100_000);
    const imap = parseServer(xml, "incomingServer", "imap");
    const smtp = parseServer(xml, "outgoingServer", "smtp");
    if (!imap || !smtp) return undefined;
    return {
      provider: "custom",
      name: tag(xml, "displayShortName") ?? tag(xml, "displayName") ?? domain,
      imap: imap.ep,
      smtp: smtp.ep,
      user: /LOCALPART/.test(imap.user) ? "local" : "email",
      method: "password",
      sure: true,
    };
  } catch {
    return undefined;
  }
}

export async function discover(email: string): Promise<Discovery> {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  const known = providerForDomain(domain);
  if (known) return fromProvider(known);
  const mx = await resolveMx(domain).catch(() => []);
  for (const { exchange } of mx.sort((a, b) => a.priority - b.priority)) {
    const hit = MX_HINTS.find(([re]) => re.test(exchange));
    if (hit) return fromProvider(settingsFor(providerById(hit[1])!, domain, exchange));
  }
  const listed = await directory(domain);
  if (listed) return listed;
  const parent = mx[0]?.exchange.split(".").slice(-2).join(".");
  if (parent && parent !== domain) {
    const host = await directory(parent);
    if (host) return { ...host, sure: false };
  }
  return {
    provider: "custom",
    name: domain,
    imap: { host: `imap.${domain}`, port: 993, security: "tls" },
    smtp: { host: `smtp.${domain}`, port: 465, security: "tls" },
    user: "email",
    method: "password",
    sure: false,
  };
}
