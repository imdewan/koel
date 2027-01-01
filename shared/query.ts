/** Search syntax shared by the search box, split inboxes, the assistant and agents: `from:sam is:unread budget`, `from:sam OR from:mia`, `(lunch OR dinner) -in:sent`. */

export type Query = {
  words: string[];
  from: string[];
  to: string[];
  subject: string[];
  not: string[];
  account: string[];
  tag: string[];
  in?: string;
  cat?: string;
  unread?: boolean;
  starred?: boolean;
  attachment?: boolean;
  after?: number;
  before?: number;
};

const TOKEN = /(-?)(?:([a-z]+):)?(?:"([^"]*)"|(\S+))/gi;

function toDate(value: string): number | undefined {
  const relative = /^(\d+)([dwmy])$/i.exec(value);
  if (relative) {
    const days = { d: 1, w: 7, m: 30, y: 365 }[relative[2].toLowerCase()]!;
    return Date.now() - Number(relative[1]) * days * 86_400_000;
  }
  const parts = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/.exec(value);
  if (!parts) return undefined;
  return new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3] ?? 1)).getTime();
}

const category = (word: string): string => (/^promo/.test(word) ? "promo" : /^(money|transactions?|receipts?|purchases?)$/.test(word) ? "money" : word);

export function parseQuery(text: string): Query {
  const q: Query = { words: [], from: [], to: [], subject: [], not: [], account: [], tag: [] };
  for (const m of text.matchAll(TOKEN)) {
    const [, minus, rawKey, quoted, bare] = m;
    const key = rawKey?.toLowerCase();
    const value = (quoted ?? bare ?? "").toLowerCase();
    if (!value) continue;
    if (minus) {
      q.not.push(key ? `${key}:${value}` : value);
      continue;
    }
    switch (key) {
      case undefined: q.words.push(value); break;
      case "from": q.from.push(value); break;
      case "to": case "cc": q.to.push(value); break;
      case "subject": q.subject.push(value); break;
      case "account": q.account.push(value); break;
      case "tag": case "label": q.tag.push(value); break;
      case "in": case "folder": q.in = value; break;
      case "category": q.cat = category(value); break;
      case "is":
        if (value === "unread") q.unread = true;
        else if (value === "read") q.unread = false;
        else if (value === "starred") q.starred = true;
        else if (/^(important|other|news|promo(tions?)?|transactions?|social)$/.test(value)) q.cat = category(value);
        break;
      case "has": if (/^(attachments?|files?)$/.test(value)) q.attachment = true; break;
      case "after": case "since": case "newer": q.after = toDate(value); break;
      case "before": case "older": q.before = toDate(value); break;
      default: q.words.push(`${key}:${value}`);
    }
  }
  return q;
}

/* OR and brackets */

const PIECE = /(-?(?:[a-z]+:)?\()|(\))|(-?(?:[a-z]+:)?"[^"]*"|[^\s()"]+(?:"[^"]*")?|")/gi;
/** More combinations than anybody writes by hand. Keeps a pasted text from growing without end. */
const MOST = 200;
/** One inner list is a set of terms that must all hold. One of the lists has to. */
type Ways = string[][];
const both = (a: Ways, b: Ways): Ways => a.flatMap((x) => b.map((y) => [...x, ...y])).slice(0, MOST);
const opposite = (ways: Ways): Ways => ways.reduce<Ways>((all, terms) => both(all, terms.map((t) => [t.startsWith("-") ? t.slice(1) : `-${t}`])), [[]]);

/**
 * A search with OR in it, as plain searches of which one has to fit. OR joins its two neighbours, as in Gmail:
 * `a OR b c` is (a or b) and c. Without OR or brackets this is the search itself.
 */
export function alternatives(text: string): string[] {
  if (!/\b(OR|AND)\b|[()|]/.test(text)) return [text];
  const pieces = [...text.matchAll(PIECE)].map((m) => m[0]);
  let i = 0;
  const one = (): Ways | null => {
    const p = pieces[i];
    if (p === undefined || p === ")") return null;
    i++;
    if (!p.endsWith("(")) return /^"?$/.test(p) ? [[]] : [[p]];
    const inner = all();
    if (pieces[i] === ")") i++;
    const key = /^-?([a-z]+:)?/i.exec(p)?.[1] ?? "";
    const ways = key ? inner.map((terms) => terms.map((t) => (/^-?[a-z]+:/i.test(t) ? t : t.startsWith("-") ? `-${key}${t.slice(1)}` : key + t))) : inner;
    return p.startsWith("-") ? opposite(ways) : ways;
  };
  const all = (): Ways => {
    let sum: Ways = [[]];
    for (;;) {
      while (pieces[i] === "OR" || pieces[i] === "|" || pieces[i] === "AND") i++;
      let ways = one();
      if (!ways) return sum;
      while (pieces[i] === "OR" || pieces[i] === "|") {
        i++;
        const next = one();
        if (next) ways = [...ways, ...next];
      }
      sum = both(sum, ways);
    }
  };
  let ways = all();
  // A bracket that closes what was never opened is skipped.
  while (i < pieces.length) {
    i++;
    ways = both(ways, all());
  }
  // An empty side would fit every mail there is.
  const said = ways.filter((terms) => terms.length).map((terms) => terms.join(" "));
  return said.length ? [...new Set(said)] : [text];
}

/* The filter menu, as a search */

/** What a list is narrowed down to. Everything chosen has to hold. Several accounts or tags mean any one of them. */
export type Filter = {
  read?: "unread" | "read";
  starred?: boolean;
  files?: boolean;
  sender?: string;
  words?: string;
  /** Within this time, or with a minus, longer ago than it. */
  when?: "1d" | "7d" | "30d" | "-30d" | "-1y";
  /** Days as they are written in a date field, both included. */
  after?: string;
  before?: string;
  accounts?: string[];
  tags?: string[];
};

const quoted = (key: string, value: string) => `${key}:"${value.replace(/"/g, "")}"`;
const anyOf = (key: string, values: string[] = []) => (values.length > 1 ? `(${values.map((x) => quoted(key, x)).join(" OR ")})` : values.length ? quoted(key, values[0]) : "");
function dayAfter(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const next = new Date(y, m - 1, d + 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
}

/** The same thing in the words of the search box, so a filter can also be searched everywhere, or kept as a tab. */
export function filterQuery(f: Filter): string {
  const words = f.words?.trim() ?? "";
  return [
    f.read && `is:${f.read}`,
    f.starred && "is:starred",
    f.files && "has:attachment",
    f.sender?.trim() && quoted("from", f.sender.trim()),
    f.when && (f.when.startsWith("-") ? `older:${f.when.slice(1)}` : `newer:${f.when}`),
    f.after && `after:${f.after}`,
    f.before && `before:${dayAfter(f.before)}`,
    anyOf("account", f.accounts),
    anyOf("tag", f.tags),
    /\b(OR|AND)\b|\|/.test(words) ? `(${words})` : words,
  ].filter(Boolean).join(" ");
}
