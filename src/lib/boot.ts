import type { Vault } from "../../shared/types.ts";
import { clearHistory, clearQueue, loadQueue } from "./actions.ts";
import { api } from "./api.ts";
import { backFromGoogle } from "./google.ts";
import { load, mailbox, refreshRules, reset, thread } from "./mailbox.ts";
import { compose, loadDrafts, newMessage, putAwayDrafts } from "./outbox.ts";
import { followPlace, forgetPlace, lastPlace } from "./place.ts";
import { enterDemo, onClose, onOpen, session, start, update } from "./session.ts";
import { arrived } from "./automate.ts";
import { onFresh, startSync, stopSync, syncAccount } from "./sync.ts";
import { resumeSetup } from "./setup.ts";
import { applyTheme } from "./theme.ts";
import { firstTab, tabsFor } from "./tabs.ts";
import { homeOf, restoreUi, ui, type View } from "./ui.ts";
import { unreadByProfile } from "./view.ts";

/** Ties the pieces together: what happens when the vault opens, changes and closes. */

let accountsKey = "";
/** What decides which tab mail lands in. */
const sorting = (v: Vault): string => v.rules.map((r) => r.id + r.cat + (r.promo ?? "") + (r.tab ?? "")).join() + (v.settings.promos ?? true) + JSON.stringify(v.settings.tabs?.show ?? "") + v.noted.map((n) => (n.c ? n.id + n.c : "")).join("");
let rulesKey = "";

function followVault(): void {
  const { status, vault } = session.get();
  if (status !== "open" || !mailbox.get().ready) return;
  const accounts = vault.accounts.map((a) => `${a.id}:${a.email}:${a.auth.user}`).join();
  const rules = sorting(vault);
  if (accounts !== accountsKey || rules !== rulesKey) {
    const before = new Set(accountsKey.split(",").map((x) => x.split(":")[0]));
    accountsKey = accounts;
    rulesKey = rules;
    refreshRules();
    // An account added on another device starts syncing here straight away.
    for (const a of vault.accounts) if (!before.has(a.id)) void syncAccount(a, "full");
    window.koel?.watch(vault.accounts.map((a) => ({ id: a.id, access: { imap: a.imap, smtp: a.smtp, auth: a.auth } })));
  }
  const { profileId, accountId } = ui.get();
  const first = homeOf(vault.profiles[0]?.id);
  if (profileId ? profileId !== homeOf(profileId) || !vault.profiles.some((p) => p.id === profileId) : vault.profiles.length === 1) ui.set({ profileId: first, accountId: null });
  // The tab on screen was hidden or deleted, here or on another device.
  else if (!tabsFor(vault, profileId).some((t) => t.id === ui.get().split)) ui.set({ split: firstTab(profileId) });
  else if (accountId && !vault.accounts.some((a) => a.id === accountId)) ui.set({ accountId: null });
  // An account can be left behind when its profile was deleted on another device. It must not disappear with it.
  const lost = first && vault.accounts.some((a) => !vault.profiles.some((p) => p.id === a.profileId));
  if (lost) update((v) => { for (const a of v.accounts) if (!v.profiles.some((p) => p.id === a.profileId)) Object.assign(a, { profileId: first, t: Date.now() }); });
}

let badge = -1;
function updateBadge(): void {
  if (session.get().status !== "open") return;
  const n = Object.values(unreadByProfile()).reduce((a, b) => a + b, 0);
  if (n === badge) return;
  badge = n;
  document.title = n ? `(${n}) Koel` : "Koel";
  // On the icon: the desktop app's, or that of a Koel installed from the browser.
  if (window.koel) window.koel.setBadge(n);
  else void navigator.setAppBadge?.(n).catch(() => {});
}

/** Links that open Koel at something: mailto handlers and app shortcuts. */
function openFromLink(): void {
  const q = new URLSearchParams(location.search);
  const mailto = q.get("mailto");
  if (!mailto && !q.has("compose")) return;
  history.replaceState(null, "", location.pathname + location.hash);
  if (session.get().vault.accounts.length) composeTo(mailto ?? "");
}

let later: string | null = null;
/** From the desktop shell: a mail link was clicked somewhere, perhaps while this was still locked. */
export function openMailLink(link: string): void {
  if (session.get().status !== "open") later = link;
  else if (session.get().vault.accounts.length) composeTo(link);
}

export function composeTo(link: string): void {
  const [address, query] = link.replace(/^mailto:/i, "").split("?");
  const q = new URLSearchParams(query ?? "");
  const list = (s: string | null) => (s ?? "").split(",").map((e) => decodeURIComponent(e).trim()).filter(Boolean).map((email) => ({ name: "", email }));
  const text = q.get("body");
  newMessage({
    ...(address || q.get("to") ? { to: list([address, q.get("to")].filter(Boolean).join(",")) } : {}), ...(q.get("cc") ? { cc: list(q.get("cc")) } : {}), ...(q.get("subject") ? { subject: q.get("subject")! } : {}),
    ...(text ? { html: text.split(/\r?\n/).map((l) => `<div>${l.replace(/&/g, "&amp;").replace(/</g, "&lt;") || "<br>"}</div>`).join("") } : {}),
  });
}

/** Mail that came in just before a reload may not have been saved yet. It is there again in a moment, unless they have gone elsewhere by then. */
function reopen(id: string): void {
  const page = () => { const { view, settings, accountId, profileId } = ui.get(); return JSON.stringify([view, settings, accountId, profileId]); };
  const then = page();
  const mine = opened;
  const look = () => {
    if (mine !== opened || ui.get().open || page() !== then) return stop();
    if (!thread(id)) return;
    stop();
    ui.set({ open: id, focus: id });
  };
  const end = setTimeout(() => stop(), 15_000);
  const off = mailbox.subscribe(look);
  const stop = () => { clearTimeout(end); off(); };
  look();
}

/** An account or a tag can have gone since, on another device. */
function isThere(view: View): boolean {
  const { accounts, tags } = session.get().vault;
  return view.kind === "folder" ? accounts.some((a) => a.id === view.acc) : view.kind === "tag" ? tags.some((t) => t.id === view.id) : true;
}

let opened = 0;
onOpen(() => {
  const mine = ++opened;
  accountsKey = session.get().vault.accounts.map((a) => `${a.id}:${a.email}:${a.auth.user}`).join();
  rulesKey = sorting(session.get().vault);
  restoreUi();
  applyTheme();
  if (!session.get().demo) resumeSetup();
  void (async () => {
    // A reload comes back to where this tab was. First the page, then what was open on it, once the mail is here.
    const was = session.get().demo ? null : await lastPlace();
    if (mine !== opened) return;
    if (was && isThere(was.view)) ui.set({ view: was.view, split: tabsFor(session.get().vault, ui.get().profileId).some((t) => t.id === was.split) ? was.split : ui.get().split, filter: was.filter, settings: was.settings, chat: was.chat, chatWide: was.chatWide });
    await load();
    if (mine !== opened) return;
    await Promise.all([loadQueue(), loadDrafts()]);
    if (mine !== opened) return;
    if (was?.open) reopen(was.open);
    if (was?.writing && compose.get().drafts[was.writing]) compose.set({ active: was.writing });
    // On the web, another tab may be writing them right now.
    if (window.koel) putAwayDrafts();
    followPlace();
    startSync();
    followVault();
    window.koel?.watch(session.get().vault.accounts.map((a) => ({ id: a.id, access: { imap: a.imap, smtp: a.smtp, auth: a.auth } })));
    openFromLink();
    if (later) openMailLink(later);
    later = null;
  })();
});
onClose(() => {
  opened++;
  forgetPlace();
  badge = -1;
  document.title = "Koel";
  stopSync();
  reset();
  clearQueue();
  clearHistory();
  compose.set({ drafts: {}, active: null });
  api.useMail(null);
  if (window.koel) window.koel.setBadge(0);
  else void navigator.clearAppBadge?.().catch(() => {});
  window.koel?.watch([]);
  ui.set({ open: null, focus: null, overlay: null, settings: null, toasts: [], selected: new Set() });
});

export async function openDemo(extra = 0): Promise<void> {
  const { demoMail, demoVault } = await import("./demo.ts");
  api.useMail(demoMail(extra));
  enterDemo(demoVault());
}

export async function boot(): Promise<void> {
  onFresh(arrived);
  session.subscribe(followVault);
  mailbox.subscribe(() => {
    followVault();
    updateBadge();
  });
  session.subscribe(() => applyTheme());
  window.koel?.onMail((id) => {
    const a = session.get().vault.accounts.find((x) => x.id === id);
    if (a) void syncAccount(a, "quick");
  });
  const version = (v: KoelVersion) => ui.set({ version: v });
  void window.koel?.version.get().then(version);
  window.koel?.version.onChange(version);
  const config = api.loadConfig().catch(() => null);
  const demo = new URLSearchParams(location.search).get("demo");
  if (demo !== null) return openDemo(Number(demo) || 0);
  // The saved copy opens without waiting for the server, so a good connection is never needed to read mail.
  await start();
  if (session.get().status === "new") await config;
  await backFromGoogle();
}
