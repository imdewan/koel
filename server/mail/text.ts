/** Decoding for message parts, tolerant of the partial and malformed data real mail contains. */

export function decodeTransfer(data: Buffer, encoding = "", partial = false): Buffer {
  const enc = encoding.toLowerCase();
  if (enc === "base64") {
    let s = data.toString("latin1").replace(/[^A-Za-z0-9+/=]/g, "");
    if (partial) s = s.slice(0, s.length - (s.length % 4));
    return Buffer.from(s, "base64");
  }
  if (enc === "quoted-printable") {
    let s = data.toString("latin1");
    if (partial) s = s.replace(/=[0-9A-Fa-f]?$/, "");
    s = s.replace(/(?<![ \t])[ \t]+(?=\r?\n|$)/g, "").replace(/=\r?\n/g, "");
    const out = Buffer.allocUnsafe(s.length);
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c === 61 && i + 2 < s.length + 0 && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) {
        out[n++] = parseInt(s.slice(i + 1, i + 3), 16);
        i += 2;
      } else out[n++] = c;
    }
    return out.subarray(0, n);
  }
  return data;
}

export function decodeCharset(data: Buffer, charset = "utf-8"): string {
  const name = charset.toLowerCase().replace(/^cp-?(\d+)$/, "windows-$1").replace(/^us-ascii$|^ansi.*$|^unknown.*$/, "utf-8");
  try {
    return new TextDecoder(name || "utf-8").decode(data);
  } catch {
    return new TextDecoder("utf-8").decode(data);
  }
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘",
  rdquo: "”", ldquo: "“", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", zwnj: "", zwj: "", shy: "",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return n > 0 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : "";
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

const SKIP = /^(style|script|head|title)$/;
const BREAK = /^(p|div|tr|h[1-6]|table|ul|ol|blockquote|section|article)$/;

/** The words of an HTML message. Reads it once from start to end, so no message can make it slow. */
export function htmlToText(html: string, links = true): string {
  const out: string[] = [];
  let link: { href: string; from: number } | null = null;
  for (let at = 0; ; ) {
    const open = html.indexOf("<", at);
    out.push(html.slice(at, open < 0 ? undefined : open));
    if (open < 0) break;
    // "a < b" and "<3" are words, not tags.
    if (!/[a-z/!?]/i.test(html[open + 1] ?? "")) {
      out.push("<");
      at = open + 1;
      continue;
    }
    const comment = html.startsWith("<!--", open);
    const close = html.indexOf(comment ? "-->" : ">", open + (comment ? 4 : 1));
    if (close < 0) break;
    at = close + (comment ? 3 : 1);
    if (comment) continue;
    const [, slash, raw] = /^<(\/?)([a-z][a-z0-9]*)/i.exec(html.slice(open, open + 20)) ?? [];
    const name = raw?.toLowerCase();
    if (!name) continue;
    if (!slash && SKIP.test(name)) {
      const end = new RegExp(`</${name}\\s*>`, "gi");
      end.lastIndex = at;
      if (!end.exec(html)) break;
      at = end.lastIndex;
    } else if (!slash && name === "li") out.push("\n- ");
    else if (name === "br" || name === "hr" || (slash && BREAK.test(name))) out.push("\n");
    else if (links && name === "a" && !slash) {
      const href = /\shref\s*=\s*["']?(https?:[^"'\s>]+)/i.exec(html.slice(open, close))?.[1];
      link = href ? { href, from: out.length } : null;
    } else if (links && name === "a" && link) {
      const label = out.slice(link.from).join("").trim();
      if (!label || label === link.href) out.splice(link.from, Infinity, link.href);
      else out.push(` (${link.href})`);
      link = null;
    }
  }
  return decodeEntities(out.join(""))
    .replace(/[\u200b-\u200f\u2060\ufeff\u034f\u00ad]/g, "")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A page, although the sender calls it plain text. */
const CODED = /^\s*<(!doctype html|!--|html|head|body|meta|style|table|div|p|br|center|span|font|b|strong)\b[^>]*>/i;

/** One line for the list: no quoted history, no markup, no invisible padding newsletters add. */
export function makeSnippet(raw: string, isHtml: boolean): string {
  let text = isHtml || CODED.test(raw) ? htmlToText(raw, false) : decodeEntities(raw);
  text = text
    .replace(/^>.*$/gm, "")
    .replace(/^On .{8,120} wrote:\s*$/gm, "")
    .replace(/\(?https?:\/\/\S+\)?/g, "")
    .replace(/[\u200b-\u200f\u2060\ufeff\u034f\u00ad\u2007]/g, "")
    .replace(/[-_=*~]{4,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // What senders leave in the plain version when they only care about the other one.
  if (!isHtml && text.length < 220 && /^default email text body$|\b(requires?|needs?|enable|does not support|doesn'?t support|cannot display|unable to (view|display)|(view|read|see|open) (this|the)( \w+)? ?(e-?mail|message|newsletter)?( \w+){0,3}) (an? )?html\b/i.test(text)) return "";
  return text.slice(0, 180);
}

export function parseHeaders(raw: Buffer | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const line of raw.toString("utf8").replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) out[line.slice(0, i).trim().toLowerCase()] ??= line.slice(i + 1).trim();
  }
  return out;
}

/** Mail is younger than this. Anything else is a date that got lost or was never there. */
const SANE = Date.UTC(1985, 0);
export const time = (d: unknown): number => { const t = d ? new Date(d as string).getTime() : 0; return t > SANE ? t : 0; };
/** When a message came past the last server on its way, going by what that server wrote on it. */
export function passedAt(headers = ""): number {
  for (const line of headers.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const at = time((/^delivery-date:\s*(.+)/i.exec(line)?.[1] ?? /;\s*([^;]+)$/.exec(line)?.[1])?.replace(/\s*\([^)]*\)\s*$/, ""));
    if (at) return at;
  }
  return 0;
}
