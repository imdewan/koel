import type { Header } from "../../shared/types.ts";
import { siteOf } from "../marks.ts";

/**
 * Did this message really come from the domain it names? The mail provider checks that on arrival and writes
 * its answer (DMARC) into the message. A sender can write the same line, so only an answer signed with the
 * provider's own name counts, and only its first one, because each server adds its line above the others.
 */
const SIGNS_AS: [RegExp, RegExp | null][] = [
  [/(^|\.)(gmail|googlemail|google)\.com$/, /^mx\.google\.com$/],
  // Microsoft leaves its name out.
  [/(^|\.)(office365|outlook|office|hotmail)\.com$/, null],
  [/(^|\.)(me|icloud|mac)\.com$/, /(^|\.)icloud\.com$/],
  [/(^|\.)(yahoo|aol)\.com$/, /(^|\.)(yahoo|aol)\.com$/],
  [/(^|\.)(fastmail|messagingengine)\.com$/, /(^|\.)messagingengine\.com$/],
  [/(^|\.)zoho(mail)?\.[a-z.]+$/, /^mx\.zoho(mail)?\.(com|eu|in|jp|sa|com\.au)$/],
  // Proton Bridge runs on this computer.
  [/^(127\.0\.0\.1|localhost)$/, /(^|\.)proton(mail)?\.(ch|me)$/],
];

/** Quoted text and comments may repeat what the sender wrote, semicolons included. */
const plain = (s: string): string => {
  let out = s.replace(/"(\\.|[^"\\])*"/g, "_");
  for (let before = ""; before !== out; ) {
    before = out;
    out = out.replace(/\((\\.|[^()\\])*\)/g, " ");
  }
  return out;
};

export function senderCheck(raw: Buffer | undefined, imapHost: string, from: string): Header["auth"] {
  const host = imapHost.toLowerCase();
  const domain = from.toLowerCase().split("@")[1] ?? "";
  const site = domain && siteOf(domain);
  if (!raw || !site) return undefined;
  const known = SIGNS_AS.find(([h]) => h.test(host));
  const home = known ? null : siteOf(host);
  const seen = new Set<string>();
  for (const line of raw.toString("utf8").replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    if (!/^authentication-results:/i.test(line)) continue;
    const parts = plain(line.slice(line.indexOf(":") + 1)).split(";").map((p) => p.trim());
    const unsigned = parts[0].includes("=");
    const id = unsigned ? "" : (parts.shift() ?? "").split(/\s/)[0].toLowerCase();
    const ours = known ? (known[1] ? !unsigned && known[1].test(id) : unsigned) : !unsigned && !!home && siteOf(id) === home;
    if (!ours || seen.has(id)) continue;
    seen.add(id);
    const answers = parts.filter((p) => /^dmarc\s*=/i.test(p));
    if (answers.length !== 1) continue;
    const verdict = /^dmarc\s*=\s*(\w+)/i.exec(answers[0])?.[1].toLowerCase();
    const about = /header\.from\s*=\s*([^\s;]+)/i.exec(answers[0])?.[1].toLowerCase().replace(/^.*@/, "");
    if (!about || siteOf(about) !== site) return undefined;
    return verdict === "pass" ? "pass" : verdict === "fail" ? "fail" : undefined;
  }
  return undefined;
}
