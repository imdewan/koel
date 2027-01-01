import { type Filter, filterQuery } from "../../shared/query.ts";
import { ui } from "./ui.ts";

export const WHEN: [NonNullable<Filter["when"]>, string][] = [["1d", "24 hours"], ["7d", "7 days"], ["30d", "30 days"], ["-30d", "Older than a month"], ["-1y", "Older than a year"]];

const day = (s: string, withYear = false): string => {
  const [y, m, d] = s.split("-").map(Number);
  const at = new Date(y, m - 1, d);
  return at.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(y === new Date().getFullYear() && !withYear ? {} : { year: "numeric" }) });
};

export const filtering = (f: Filter): boolean => !!filterQuery(f);

/** Each thing a filter asks for, in words, and the filter without it. */
export function filterParts(f: Filter): { label: string; without: Filter }[] {
  const out: { label: string; without: Filter }[] = [];
  const add = (label: string, gone: Partial<Filter>) => out.push({ label, without: { ...f, ...gone } });
  if (f.read) add(f.read === "unread" ? "Unread" : "Read", { read: undefined });
  if (f.starred) add("Starred", { starred: undefined });
  if (f.files) add("With files", { files: undefined });
  if (f.sender?.trim()) add(`From ${f.sender.trim()}`, { sender: undefined });
  if (f.words?.trim()) add(`“${f.words.trim()}”`, { words: undefined });
  if (f.when) add(f.when.startsWith("-") ? WHEN.find(([id]) => id === f.when)![1] : `Last ${WHEN.find(([id]) => id === f.when)![1]}`, { when: undefined });
  if (f.after && f.before) add(f.after === f.before ? day(f.after) : `${day(f.after, f.after.slice(0, 4) !== f.before.slice(0, 4))} to ${day(f.before, f.after.slice(0, 4) !== f.before.slice(0, 4))}`, { after: undefined, before: undefined });
  else if (f.after) add(`Since ${day(f.after)}`, { after: undefined });
  else if (f.before) add(`Until ${day(f.before)}`, { before: undefined });
  for (const a of f.accounts ?? []) add(a, { accounts: f.accounts!.filter((x) => x !== a) });
  for (const t of f.tags ?? []) add(t, { tags: f.tags!.filter((x) => x !== t) });
  return out;
}

export const narrowTo = (filter: Filter): void => ui.set({ filter, focus: null, open: null, selected: new Set() });
