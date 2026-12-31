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
    s = s.replace(/[ \t]+(?=\r?\n|$)/g, "").replace(/=\r?\n/g, "");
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

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?(-->|$)/g, "")
      .replace(/<(style|script|head|title)\b[\s\S]*?(<\/\1\s*>|$)/gi, "")
      .replace(/<a\b[^>]*\bhref\s*=\s*["']?(https?:[^"'\s>]+)[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, inner: string) => {
        const label = inner.replace(/<[^>]*>/g, "").trim();
        return !label || label === href ? href : `${inner} (${href})`;
      })
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<(br|hr)\b[^>]*>/gi, "\n")
      .replace(/<\/(p|div|tr|h[1-6]|table|ul|ol|blockquote|section|article)\s*>/gi, "\n")
      .replace(/<[^>]*(>|$)/g, ""),
  )
    .replace(/[\u200b-\u200f\u2060\ufeff\u034f\u00ad]/g, "")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** One line for the list: no quoted history, no markup, no invisible padding newsletters add. */
export function makeSnippet(raw: string, isHtml: boolean): string {
  let text = isHtml ? htmlToText(raw.replace(/<a\b[^>]*>/gi, "").replace(/<\/a>/gi, "")) : decodeEntities(raw);
  text = text
    .replace(/^>.*$/gm, "")
    .replace(/^On .{8,120} wrote:\s*$/gm, "")
    .replace(/\(?https?:\/\/\S+\)?/g, "")
    .replace(/[\u200b-\u200f\u2060\ufeff\u034f\u00ad\u2007]/g, "")
    .replace(/[-_=*~]{4,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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
