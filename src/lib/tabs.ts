import type { Category, Id, Split, TabSettings, Vault } from "../../shared/types.ts";
import { update, vault } from "./session.ts";

/**
 * The tabs of the inbox. Koel brings some of its own, people add more, and all of them can be renamed,
 * moved or hidden. "All" is not a place for mail but a look at every tab at once.
 */
export type Tab = { id: Id; name: string; /** Somebody made this one. */ own?: Split };
type Built = { id: Category | "all"; name: string; note: string; off?: true };
export const BUILT: Built[] = [
  { id: "important", name: "Important", note: "People, and what waits for you: codes, invitations, bills that are due." },
  { id: "other", name: "Other", note: "Automatic mail that is about you but can wait." },
  { id: "news", name: "News", note: "Newsletters, digests and updates." },
  { id: "promo", name: "Promotions", note: "Offers and marketing." },
  { id: "money", name: "Transactions", note: "Receipts, orders, bills and bank messages.", off: true },
  { id: "social", name: "Social", note: "Messages and news from social networks.", off: true },
  { id: "all", name: "All", note: "Everything in the inbox, in one list." },
];
const built = (id: string): Built | undefined => BUILT.find((b) => b.id === id);
export const noteOf = (id: string): string | undefined => built(id)?.note;
export const usualName = (id: string): string => built(id)?.name ?? "";

export const tabName = (id: string, v: Vault = vault()): string => v.settings.tabs?.names?.[id] || built(id)?.name || v.splits.find((s) => s.id === id)?.name || "";

const wanted = (v: Vault, id: string): boolean => v.settings.tabs?.show?.[id] ?? (id === "promo" ? v.settings.promos !== false : !built(id)?.off);
/** Important can only go when All is there, so that nothing is ever out of sight. */
export const isOn = (v: Vault, id: string): boolean => (id === "important" ? wanted(v, id) || !wanted(v, "all") : wanted(v, id));

/** Every tab there is, hidden ones too, in the order on screen. */
export function everyTab(v: Vault): (Tab & { on: boolean })[] {
  const own = v.splits.map((s) => ({ id: s.id, name: s.name, own: s, on: wanted(v, s.id) }));
  const [first, ...rest] = BUILT.map((b) => ({ id: b.id as string, name: tabName(b.id, v), on: isOn(v, b.id) }));
  const usual: (Tab & { on: boolean })[] = [first, ...own, ...rest];
  const order = v.settings.tabs?.order;
  if (!order) return usual;
  const out = order.flatMap((id) => usual.find((t) => t.id === id) ?? []);
  // Tabs that came later stand where they would have stood, after the one before them.
  usual.forEach((t, i) => { if (!out.includes(t)) out.splice(i ? out.indexOf(usual[i - 1]) + 1 : 0, 0, t); });
  return out;
}

export const splitsFor = (v: Vault, profileId: string | null): Split[] => v.splits.filter((s) => wanted(v, s.id) && (!s.profileId || !profileId || s.profileId === profileId));
export const tabsFor = (v: Vault, profileId: string | null): Tab[] => everyTab(v).filter((t) => t.on && (!t.own?.profileId || !profileId || t.own.profileId === profileId));
/** The ones that mail can be put in. */
export const placesFor = (v: Vault): { id: Category; name: string }[] => everyTab(v).filter((t) => !t.own && t.id !== "all" && t.on).map((t) => ({ id: t.id as Category, name: t.name }));
export const hasTab = (v: Vault, id: string): boolean => isOn(v, id);

/** Where the inbox opens. */
export function firstTab(profileId: string | null, v: Vault = vault()): Id {
  const tabs = tabsFor(v, profileId);
  const pick = (id?: string) => tabs.find((t) => t.id === id)?.id;
  return pick(v.settings.tabs?.first) ?? pick("important") ?? tabs[0]?.id ?? "important";
}

export const setTabs = (change: TabSettings): void => update((v) => { v.settings = { ...v.settings, tabs: { ...v.settings.tabs, ...change }, t: Date.now() }; });
export const showTab = (id: Id, on: boolean): void => setTabs({ show: { ...vault().settings.tabs?.show, [id]: on, ...(id === "all" && !on ? { important: true } : {}) } });
export function moveTab(id: Id, step: number, among?: Id[]): void {
  const order = everyTab(vault()).map((t) => t.id);
  const near = among ?? order;
  const other = near[near.indexOf(id) + step];
  if (!other) return;
  order.splice(order.indexOf(id), 1);
  order.splice(order.indexOf(other) + (step > 0 ? 1 : 0), 0, id);
  setTabs({ order });
}
export function nameTab(id: Id, name: string): void {
  const names = { ...vault().settings.tabs?.names };
  if (name.trim() && name.trim() !== usualName(id)) names[id] = name.trim();
  else delete names[id];
  setTabs({ names });
}
