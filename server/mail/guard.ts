import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { Endpoint } from "../../shared/types.ts";
import { MailError, toMailError } from "./errors.ts";

/** Ranges that must never be reachable through a public server: this machine, its network, metadata services. */
const blocked4 = new BlockList();
const blocked6 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked4.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 127], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 23], ["2001:db8::", 32],
  ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) blocked6.addSubnet(net, bits, "ipv6");

export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (!kind) return false;
  // Two lists, because Node also tests an IPv4 address against ::ffff:0:0/96, and that would match all of them.
  return kind === 6 ? !blocked6.check(ip, "ipv6") : !blocked4.check(ip, "ipv4");
}

const MAIL_PORTS = new Set([143, 993, 465, 587, 2525]);

let allowPrivate = false;
/** The desktop app, or a server on your own computer, may talk to whatever you point it at, Proton Bridge included. A public server may not. */
export function setAllowPrivate(value: boolean): void {
  allowPrivate = value;
}
export const allowsPrivate = (): boolean => allowPrivate;

/** Another address for each try, of the same kind as the first: many hosts, Vercel among them, have no way out over IPv6. */
export function addressFor(all: string[], turn: number): string {
  const alike = all.filter((a) => isIP(a) === isIP(all[0]));
  return alike[turn % alike.length];
}

export type Target = { host: string; port: number; servername: string; local: boolean };

/**
 * Resolve a host once, check every address, and connect to the checked address. Resolving again at
 * connect time would let a hostile DNS server swap in a private one. `turn` picks another of its addresses.
 */
export async function resolveTarget(ep: Endpoint, turn = 0): Promise<Target> {
  const name = ep.host.trim().toLowerCase().replace(/\.$/, "");
  if (!name || !/^[a-z0-9.:_-]+$/.test(name)) throw new MailError("connect", "That server name is not valid.");
  if (allowPrivate) {
    const local = name === "localhost" || name === "127.0.0.1" || name === "::1";
    return { host: name, port: ep.port, servername: isIP(name) ? "" : name, local };
  }
  if (!MAIL_PORTS.has(ep.port)) throw new MailError("blocked", `Port ${ep.port} is not a mail port this server will connect to.`);
  if (ep.security === "none") throw new MailError("blocked", "This server only makes encrypted connections.");
  let addresses: { address: string }[];
  try {
    addresses = isIP(name) ? [{ address: name }] : await lookup(name, { all: true, verbatim: false });
  } catch (err) {
    throw toMailError(Object.assign(new Error(), { code: (err as { code?: string }).code === "EAI_AGAIN" ? "EAI_AGAIN" : "ENOTFOUND" }), name);
  }
  if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address))) {
    throw new MailError("blocked", `${name} is not a public mail server.`);
  }
  return { host: addressFor(addresses.map((a) => a.address), turn), port: ep.port, servername: isIP(name) ? "" : name, local: false };
}

/** Fetch for URLs that came out of an email. Same rules, HTTPS only, no redirects followed. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (url.protocol !== "https:" || (url.port && url.port !== "443")) throw new MailError("blocked", "Only https links are allowed here.");
  const name = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(name) ? [{ address: name }] : await lookup(name, { all: true });
  if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address))) throw new MailError("blocked", "That link does not point to a public site.");
  return url;
}
