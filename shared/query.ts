/** Search syntax shared by the search box, split inboxes and agents: `from:sam is:unread budget`. */

export type Query = {
  words: string[];
  from: string[];
  to: string[];
  subject: string[];
  not: string[];
  account: string[];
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

export function parseQuery(text: string): Query {
  const q: Query = { words: [], from: [], to: [], subject: [], not: [], account: [] };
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
      case "in": case "folder": q.in = value; break;
      case "category": q.cat = value; break;
      case "is":
        if (value === "unread") q.unread = true;
        else if (value === "read") q.unread = false;
        else if (value === "starred") q.starred = true;
        else if (["important", "other", "news"].includes(value)) q.cat = value;
        break;
      case "has": if (/^(attachments?|files?)$/.test(value)) q.attachment = true; break;
      case "after": case "since": case "newer": q.after = toDate(value); break;
      case "before": case "older": q.before = toDate(value); break;
      default: q.words.push(`${key}:${value}`);
    }
  }
  return q;
}
