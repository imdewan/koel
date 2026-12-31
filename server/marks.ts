import { X509Certificate } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { gunzipSync } from "node:zlib";
import { getDomain } from "tldts";
import type { Mark } from "../shared/types.ts";
import { MARK_ROOTS } from "./mark-roots.ts";
import { pinnedFetch } from "./pinned.ts";

/**
 * Verified logos, known as BIMI. A company publishes a certificate next to its domain. An authority has
 * checked that the company owns both the domain and the trademark, and the logo itself is sealed inside.
 */

/** mail.shop.example.co.uk belongs to example.co.uk. */
export const siteOf = (host: string): string | null => getDomain(host, { allowPrivateDomains: true });

const FOR_LOGOS = "1.3.6.1.5.5.7.3.31";
const DATA = "data:image/svg+xml;base64,";
const roots = MARK_ROOTS.map((b) => new X509Certificate(Buffer.from(b, "base64")));

const field = (name: string, key: string): string | undefined => name.split("\n").find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1).replace(/\\(.)/g, "$1");
const current = (x: X509Certificate, now: number) => Date.parse(x.validFrom) <= now && now <= Date.parse(x.validTo);

/** Signed by `parent`, and `parent` was allowed to sign. */
const signedBy = (x: X509Certificate, parent: X509Certificate) => parent.ca && x.checkIssued(parent) && x.verify(parent.publicKey);

export function readMark(pem: string, site: string, now = Date.now(), trusted = roots): Mark | null {
  let chain: X509Certificate[];
  try {
    chain = (pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []).slice(0, 6).map((b) => new X509Certificate(b));
  } catch {
    return null;
  }
  const leaf = chain[0];
  if (!leaf || leaf.ca || !leaf.keyUsage?.includes(FOR_LOGOS)) return null;
  let at = leaf;
  for (let i = 0; ; i++) {
    if (!current(at, now)) return null;
    const root = trusted.find((r) => signedBy(at, r));
    if (root) {
      if (!current(root, now)) return null;
      break;
    }
    const next = chain.find((x) => x !== at && signedBy(at, x));
    if (!next || i > 3) return null;
    at = next;
  }
  const names = (leaf.subjectAltName ?? "").split(/,\s*/).filter((s) => s.startsWith("DNS:")).map((s) => s.slice(4).toLowerCase().replace(/^.*\._bimi\./, ""));
  if (!names.includes(site)) return null;

  const start = leaf.raw.indexOf(DATA);
  const sealed = start < 0 ? null : /^[A-Za-z0-9+/=]+/.exec(leaf.raw.subarray(start + DATA.length).toString("latin1"));
  if (!sealed) return null;
  let svg: Buffer;
  try {
    svg = gunzipSync(Buffer.from(sealed[0], "base64"), { maxOutputLength: 128 * 1024 });
  } catch {
    return null;
  }
  if (!/<svg[\s>]/i.test(svg.toString("utf8"))) return null;
  // "Registered" and "Government" marks were checked as trademarks. The others only show the logo was in use.
  const kind = field(leaf.subject, "1.3.6.1.4.1.53087.1.13") ?? "";
  return {
    src: `${DATA}${svg.toString("base64")}`, owner: field(leaf.subject, "O") ?? field(leaf.subject, "CN") ?? site,
    by: (field(leaf.issuer, "O") ?? "").replace(/,? (Inc\.?|LLC|nv-sa|Corp(oration)?\.?)$/i, ""), trademark: /registered mark|government mark/i.test(kind),
  };
}

const dns = new Resolver({ timeout: 3000, tries: 2 });
async function record(name: string, version: string): Promise<Record<string, string> | null> {
  let rows: string[][];
  try {
    rows = await dns.resolveTxt(name);
  } catch (err) {
    if (/ENOTFOUND|ENODATA/.test((err as NodeJS.ErrnoException).code ?? "")) return null;
    throw err;
  }
  const text = rows.map((r) => r.join("")).find((r) => new RegExp(`^v\\s*=\\s*${version}\\s*(;|$)`, "i").test(r));
  return text ? Object.fromEntries(text.split(";").map((p) => [p.slice(0, p.indexOf("=")).trim().toLowerCase(), p.slice(p.indexOf("=") + 1).trim()])) : null;
}

/**
 * Asked for the company's main domain only. Were it asked for the full one, a sender could give each person
 * a name of their own, such as anna.example.com, and see from the question that Anna's mail had arrived.
 */
export async function findMark(site: string): Promise<Mark | null> {
  const logo = await record(`default._bimi.${site}`, "BIMI1");
  if (!logo?.a || !/^https:\/\//i.test(logo.a)) return null;
  // A logo means little if the domain tells the world to accept fakes of its mail.
  const rules = await record(`_dmarc.${site}`, "DMARC1");
  if (!rules || !/^(quarantine|reject)$/i.test(rules.p ?? "") || (rules.pct && rules.pct !== "100")) return null;
  const res = await pinnedFetch(logo.a, { maxBytes: 200 * 1024 });
  return res.status === 200 ? readMark(res.body, site) : null;
}
