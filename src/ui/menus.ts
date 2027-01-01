import type { AttachmentInfo, Profile } from "../../shared/types.ts";
import { aiShown, summarize, withAi } from "../lib/ai.ts";
import { markAllRead, markDone, remind, returnToInbox, sortSender, spam, toggleRead, toggleStar, trash, unsubscribe } from "../lib/actions.ts";
import { deleteTag, setTag } from "../lib/automate.ts";
import { composeTo } from "../lib/boot.ts";
import { act, answer, command, openThread, runCommand, sortedAccounts, sortedProfiles, switchAccount, switchProfile, titleOf, toggleSelect } from "../lib/commands.ts";
import { saveFile, showFile } from "../lib/files.ts";
import { allThreads, bodyNow, isMine, message, thread, type Thread } from "../lib/mailbox.ts";
import { tagsOf } from "../lib/noted.ts";
import { htmlToPlain, newMessage } from "../lib/outbox.ts";
import { session, update, vault } from "../lib/session.ts";
import { setup } from "../lib/setup.ts";
import { syncAccount, syncAll } from "../lib/sync.ts";
import { go, narrow, toast, ui } from "../lib/ui.ts";
import { everyTab, firstTab, isOn, moveTab, placesFor, setTabs, showTab, tabName, tabsFor } from "../lib/tabs.ts";
import { listing, unreadByAccount } from "../lib/view.ts";
import { fullDate, presets } from "../lib/when.ts";
import type { IconName } from "./icons.tsx";
import { type MenuContent, type MenuEntry, type MenuItem, openMenu } from "./Menu.tsx";

/** What a right click offers, for each kind of thing. Elements say what they are with data-menu. */

const key = (id: string) => command(id).keys?.[0];
/** A menu row that is one of the app's commands, with its own name and key. */
const row = (id: string, icon?: IconName, label?: string): MenuEntry => {
  const c = command(id);
  return !c.when || c.when() ? { label: label ?? titleOf(c), icon, keys: c.keys?.[0], run: () => runCommand(id) } : null;
};
const short = (text: string, n = 28) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);
export const copyText = (text: string, note = "Copied"): void => void navigator.clipboard.writeText(text).then(() => toast(note, { ms: 1800 }), () => toast("Your browser did not allow copying", { tone: "error" }));

const later = (ids: string[]): MenuItem => ({
  label: "Remind me", icon: "clock", keys: key("remind"),
  sub: [...presets().map((p) => ({ label: p.label, detail: fullDate(p.date.getTime()), run: () => act((x) => remind(x, p.date, false), ids) })), null, { label: "Pick a time", run: () => ui.set({ overlay: { kind: "remind", threads: ids } }) }],
});
const from = (name: string, email: string): MenuEntry[] => [
  { label: `All mail from ${short(name || email, 22)}`, icon: "search", run: () => go({ kind: "search", text: `from:${email}` }) },
];

function threadMenu(id: string): MenuContent | null {
  const t = thread(id);
  if (!t) return null;
  const s = ui.get();
  // A right click on one of several selected rows is about all of them. Anywhere else, only about that row.
  const ids = s.selected.has(id) ? [...s.selected] : [id];
  const many = ids.length > 1;
  const reading = s.open === id;
  const all = ids.map((x) => thread(x)).filter((x): x is Thread => !!x);
  if (!many && t.msgs.every((m) => m.draft)) return { items: [{ label: "Continue writing", icon: "draft", run: () => openThread(id) }, null, { label: "Move to Trash", icon: "trash", keys: key("trash"), run: () => act(trash, ids) }] };
  const inbox = all.some((x) => x.roles.has("inbox"));
  const sender = t.inbound?.from;
  const crowd = new Set([t.last.from, ...t.last.to, ...t.last.cc].filter((a) => !isMine(a.email)).map((a) => a.email.toLowerCase())).size > 1;
  const starred = all.every((x) => x.starred);
  const unread = all.some((x) => x.unread);
  const tabs = placesFor(vault()).map((b): MenuItem => ({ label: b.name, checked: t.cat === b.id, run: () => sortSender(sender!.email, b.id) }));
  return {
    title: many ? `${ids.length} conversations` : undefined,
    items: [
      !many && !reading ? { label: "Open", icon: "mail", keys: "enter", run: () => openThread(id) } : null,
      ...(many ? [] : [
        { label: "Reply", icon: "reply", keys: key("reply"), run: () => answer(id, "reply") } as MenuItem,
        ...(crowd ? [{ label: "Reply to all", icon: "replyAll", keys: "a", run: () => answer(id, "replyAll") } as MenuItem] : []),
        { label: "Forward", icon: "forward", keys: key("forward"), run: () => answer(id, "forward") } as MenuItem,
        ...(aiShown() ? [{ label: "Sum up", icon: "brief", keys: key("summarize"), run: () => withAi(() => { if (!reading) openThread(id); void summarize(t); }) } as MenuItem] : []),
      ]),
      null,
      inbox ? { label: "Mark done", icon: "done", keys: key("done"), run: () => act(markDone, ids) } : { label: "Move to inbox", icon: "inbox", keys: key("not-done"), run: () => act(returnToInbox, ids) },
      later(ids),
      { label: "Move to folder", icon: "folder", keys: key("move"), run: () => ui.set({ overlay: { kind: "move", threads: ids } }) },
      { label: "Tag", icon: "tag", keys: key("tag"), ...(vault().tags.length ? { sub: [...vault().tags.map((g): MenuItem => { const on = all.every((x) => tagsOf(x).some((y) => y.id === g.id)); return { label: g.name, checked: on, run: () => setTag(ids, g.id, !on) }; }), null, { label: "New tag", icon: "plus", run: () => ui.set({ overlay: { kind: "tag", threads: ids } }) }] } : { run: () => ui.set({ overlay: { kind: "tag", threads: ids } }) }) } as MenuItem,
      { label: starred ? "Remove star" : "Star", icon: "star", keys: key("star"), run: () => toggleStar(ids) },
      { label: unread ? "Mark read" : "Mark unread", icon: "unread", keys: key("read"), run: () => { toggleRead(ids); if (!unread && reading) ui.set({ open: null }); } },
      ...(reading ? [] : [{ label: s.selected.has(id) ? "Deselect" : "Select", icon: "list", keys: key("select"), run: () => toggleSelect(id) } as MenuItem]),
      null,
      ...(!many && sender ? [
        ...from(sender.name, sender.email),
        { label: "Always sort sender into", icon: "filter", sub: tabs } as MenuItem,
        ...(t.msgs.some((m) => m.unsub) ? [{ label: "Unsubscribe", icon: "close", keys: key("unsubscribe"), run: () => act((x) => x.forEach((y) => void unsubscribe(y)), [id]) } as MenuItem] : []),
      ] : []),
      null,
      ...(all.every((x) => x.roles.has("junk")) ? [] : [{ label: "Report spam", icon: "spam", keys: key("spam"), run: () => act(spam, ids) } as MenuItem]),
      ...(all.every((x) => x.roles.has("trash")) ? [] : [{ label: "Move to Trash", icon: "trash", keys: key("trash"), run: () => act(trash, ids) } as MenuItem]),
    ],
  };
}

function messageMenu(id: string): MenuContent | null {
  const m = message(id);
  if (!m) return null;
  const body = bodyNow(id);
  const inbox = thread(m.tid)?.roles.has("inbox");
  const mine = isMine(m.from.email);
  return {
    items: [
      { label: "Reply", icon: "reply", keys: key("reply"), run: () => answer(m.tid, "reply", id) },
      ...(m.to.length + m.cc.length > 1 ? [{ label: "Reply to all", icon: "replyAll", keys: "a", run: () => answer(m.tid, "replyAll", id) } as MenuItem] : []),
      { label: "Forward", icon: "forward", keys: key("forward"), run: () => answer(m.tid, "forward", id) },
      null,
      ...(inbox ? [{ label: "Mark done", icon: "done", keys: key("done"), run: () => act(markDone, [m.tid]) } as MenuItem] : []),
      later([m.tid]),
      null,
      ...(body ? [{ label: "Copy message text", icon: "copy", run: () => copyText(body.text?.trim() || htmlToPlain(body.html ?? "")) } as MenuItem] : []),
      { label: mine ? "Copy address" : "Copy sender's address", icon: "user", run: () => copyText(m.from.email) },
      ...(mine ? [] : from(m.from.name, m.from.email)),
      null,
      { label: "Move to Trash", icon: "trash", keys: key("trash"), run: () => act(trash, [m.tid]) },
    ],
  };
}

function fileMenu(id: string, part: string): MenuContent | null {
  const m = message(id);
  const files = bodyNow(id)?.attachments.filter((a) => !a.inline) ?? [];
  const f = files.find((x) => x.part === part);
  if (!m || !f) return null;
  const save = (list: AttachmentInfo[]) => list.reduce((p, x) => p.then(() => saveFile(m, x)), Promise.resolve());
  return {
    title: f.name,
    items: [
      { label: "Open", icon: "eye", run: () => showFile(m, f, files) },
      { label: "Download", icon: "download", run: () => void save([f]) },
      ...(files.length > 1 ? [{ label: `Download all ${files.length} files`, icon: "download", run: () => void save(files) } as MenuItem] : []),
      null,
      { label: "Copy file name", icon: "copy", run: () => copyText(f.name) },
    ],
  };
}

function personMenu(email: string, name: string): MenuContent {
  return {
    title: email,
    items: [
      { label: `Write to ${short(name || email, 24)}`, icon: "draft", run: () => void newMessage({ to: [{ name, email }] }) },
      ...from(name, email),
      { label: "Copy address", icon: "copy", run: () => copyText(email) },
    ],
  };
}

const unreadWhere = (test: (t: Thread) => boolean): string[] => [...allThreads()].filter((t) => t.unread && test(t)).map((t) => t.id);
const readAll = (test: (t: Thread) => boolean): MenuItem => {
  const ids = unreadWhere(test);
  return { label: "Mark all read", icon: "done", detail: ids.length ? String(ids.length) : undefined, run: () => markAllRead(ids) };
};
const check = (run: () => Promise<unknown>): MenuItem => ({ label: "Check for new mail", icon: "download", run: () => void run().then(() => toast("Up to date", { ms: 1800 })) });

function accountMenu(id: string): MenuContent | null {
  const a = vault().accounts.find((x) => x.id === id);
  if (!a) return null;
  const { accountId, syncing } = ui.get();
  const state = syncing[id];
  const profiles = sortedProfiles();
  const mine = profiles.find((p) => p.id === a.profileId);
  const settle = (profileId: string) => update((v) => { const x = v.accounts.find((y) => y.id === id); if (x) Object.assign(x, { profileId, t: Date.now() }); });
  return {
    title: a.email,
    items: [
      ...(state && state !== "busy" ? [{ label: "Connect again", icon: "key", run: () => ui.set({ overlay: { kind: "add-account", accountId: id } }) } as MenuItem, null] : []),
      { label: "New message from here", icon: "draft", run: () => void newMessage({ accountId: id }) },
      accountId === id ? { label: "Show every account", icon: "eye", run: () => ui.set({ accountId: null, open: null, focus: null, selected: new Set(), settings: null }) } : { label: "Show only this account", icon: "eye", run: () => ui.set({ profileId: ui.get().profileId && a.profileId, accountId: id, open: null, focus: null, selected: new Set(), settings: null }) },
      check(() => syncAccount(a, "full")),
      readAll((t) => t.acc === id && t.roles.has("inbox")),
      null,
      ...(profiles.length > 1 ? [{
        label: "Move to profile", icon: "user", sub: profiles.map((p) => ({ label: p.name, checked: p.id === a.profileId, run: () => {
          if (p.id === a.profileId) return;
          settle(p.id);
          toast(`${a.email} is in ${p.name} now`, { undo: () => settle(a.profileId) });
        } })),
      } as MenuItem] : []),
      ...(a.picture && mine && profiles.length > 1 && !(mine.look === "photo" && mine.photo === id) ? [{ label: `Use its photo for ${mine.name}`, icon: "user", run: () => {
        const wear = (look: Profile["look"], photo: Profile["photo"]) => update((v) => { const p = v.profiles.find((x) => x.id === mine.id); if (p) Object.assign(p, { look, photo, t: Date.now() }); });
        wear("photo", id);
        toast(`${mine.name} wears the photo of ${a.email} now`, { undo: () => wear(mine.look, mine.photo) });
      } } as MenuItem] : []),
      { label: "Copy address", icon: "copy", run: () => copyText(a.email) },
      { label: "Account settings", icon: "settings", run: () => ui.set({ settings: "accounts", overlay: null }) },
    ],
  };
}

/** Who is signed in to Koel, and the way out. */
function loginMenu(): MenuContent {
  return { title: session.get().email, items: [row("settings", "settings"), row("shortcuts", "keyboard"), null, row("lock", "lock"), row("sign-out", "leave")] };
}
export const openLogin = (el: HTMLElement): void => {
  const r = el.getBoundingClientRect();
  openMenu(loginMenu(), r.left, r.top - 4, el);
};

/** Every account, how much is unread in each, and the way to add one. */
export function openAccounts(el: HTMLElement): void {
  const { accountId, syncing } = ui.get();
  const accounts = sortedAccounts();
  const unread = unreadByAccount(true);
  const many = accounts.length > 1;
  const picked = (run: () => void) => () => { run(); if (narrow()) ui.set({ sidebar: false }); };
  const number = (n: number) => (n ? n.toLocaleString() : undefined);
  const r = el.getBoundingClientRect();
  openMenu({
    width: r.width,
    items: [
      ...(many ? [{ label: "All accounts", faces: accounts.map((a) => a.email), detail: number(Object.values(unread).reduce((a, b) => a + b, 0)), checked: !accountId, keys: "ctrl+0", run: picked(() => switchAccount(null)) } as MenuItem] : []),
      ...accounts.map((a, i): MenuItem => {
        const broken = !!syncing[a.id] && syncing[a.id] !== "busy";
        return { label: a.email, faces: [a.email], detail: broken ? "Fix" : number(unread[a.id] ?? 0), checked: many ? accountId === a.id : undefined, keys: many && i < 9 ? `ctrl+${i + 1}` : undefined, run: picked(() => (broken ? ui.set({ settings: "accounts", overlay: null }) : switchAccount(many ? a.id : null))) };
      }),
      null,
      { ...row("add-account", "plus"), label: "Add an account" } as MenuItem,
      { label: "Account settings", icon: "settings", run: picked(() => ui.set({ settings: "accounts", overlay: null })) },
    ],
  }, r.left, r.bottom + 4, el);
}

function profileMenu(id: string): MenuContent {
  const p = vault().profiles.find((x) => x.id === id);
  const accounts = new Set(vault().accounts.filter((a) => !p || a.profileId === p.id).map((a) => a.id));
  const list = sortedProfiles();
  const at = list.findIndex((x) => x.id === id);
  const shift = (by: number) => update((v) => {
    const order = list.map((x) => x.id);
    order.splice(at + by, 0, ...order.splice(at, 1));
    for (const x of v.profiles) if (x.order !== order.indexOf(x.id)) Object.assign(x, { order: order.indexOf(x.id), t: Date.now() });
  });
  return {
    title: p ? undefined : "Every profile",
    items: [
      ui.get().profileId === (p?.id ?? null) ? null : { label: p ? `Switch to ${p.name}` : "Show everything", icon: "eye", keys: p ? (at < 9 ? `ctrl+${at + 1}` : undefined) : key("all-profiles"), run: () => switchProfile(p?.id ?? null) },
      readAll((t) => accounts.has(t.acc) && t.roles.has("inbox")),
      null,
      ...(p ? [
        { label: "Edit profile", icon: "draft", run: () => ui.set({ overlay: { kind: "profile", id } }) } as MenuItem,
        { label: "Add an email account", icon: "plus", run: () => ui.set({ overlay: { kind: "add-account", profileId: id } }) } as MenuItem,
        ...(at > 0 ? [{ label: "Move left", icon: "back", run: () => shift(-1) } as MenuItem] : []),
        ...(at < list.length - 1 ? [{ label: "Move right", icon: "next", run: () => shift(1) } as MenuItem] : []),
        ...(list.length > 1 ? [{ label: "Delete profile", icon: "trash", run: () => ui.set({ overlay: { kind: "delete-profile", id } }) } as MenuItem] : []),
        null,
      ] : []),
      row("new-profile", "plus"),
      { label: "Profile settings", icon: "settings", run: () => ui.set({ settings: "profiles", overlay: null }) },
    ],
  };
}

/** Every tab there is, to show or hide right where they stand. One that was just turned on opens, so you see what it holds. */
export function openTabs(el: HTMLElement): void {
  const v = vault();
  const r = el.getBoundingClientRect();
  const flip = (id: string, name: string, on: boolean) => () => {
    showTab(id, !on);
    if (!on) return ui.set({ split: id, open: null, focus: null, selected: new Set(), filter: "all" });
    toast(`${name} is hidden. Its mail is still in the inbox.`, { undo: () => showTab(id, true) });
  };
  const { profileId } = ui.get();
  openMenu({
    title: "Tabs",
    items: [
      // Important stays while All is hidden, so that nothing is ever out of sight.
      ...everyTab(v).filter((t) => (!t.own?.profileId || !profileId || t.own.profileId === profileId) && (t.id !== "important" || isOn(v, "all"))).map((t) => ({ label: t.name, checked: t.on, run: flip(t.id, t.name, t.on) })),
      null,
      row("new-split", "plus", "Add a tab of your own"),
      { label: "Tab settings", icon: "settings", run: () => ui.set({ settings: "profiles", overlay: null }) },
    ],
  }, r.left, r.bottom + 6, el);
}

function tabMenu(id: string): MenuContent {
  const own = vault().splits.find((x) => x.id === id);
  const ids = listing({ ...ui.get(), split: id, filter: "all" }).threads.filter((t) => t.unread).map((t) => t.id);
  const { profileId } = ui.get();
  const here = tabsFor(vault(), profileId).map((t) => t.id);
  const at = here.indexOf(id);
  const hide = () => {
    const name = tabName(id);
    showTab(id, false);
    toast(`${name} is hidden. Its mail is still in the inbox.`, { undo: () => showTab(id, true) });
  };
  const drop = () => {
    const kept = structuredClone(own!);
    update((v) => { v.gone[id] = Date.now(); v.splits = v.splits.filter((x) => x.id !== id); });
    if (ui.get().split === id) ui.set({ split: firstTab(ui.get().profileId) });
    toast(`${kept.name} is removed. Its mail is still here.`, { undo: () => update((v) => { delete v.gone[id]; v.splits.push({ ...kept, t: Date.now() }); }) });
  };
  return {
    items: [
      { label: "Mark all read", icon: "done", detail: ids.length ? String(ids.length) : undefined, run: () => markAllRead(ids) },
      null,
      { label: "Open this tab first", checked: firstTab(profileId) === id, run: () => setTabs({ first: id }) },
      { label: own ? "Edit tab" : "Rename", icon: "draft", run: () => ui.set({ overlay: { kind: "split", id } }) },
      ...(at > 0 ? [{ label: "Move left", icon: "back", run: () => moveTab(id, -1, here) } as MenuItem] : []),
      ...(at < here.length - 1 ? [{ label: "Move right", icon: "next", run: () => moveTab(id, 1, here) } as MenuItem] : []),
      ...(here.length > 1 && (id !== "important" || isOn(vault(), "all")) ? [{ label: "Hide tab", icon: "eye", run: hide } as MenuItem] : []),
      null,
      row("new-split", "plus"),
      { label: "Tab settings", icon: "settings", run: () => ui.set({ settings: "profiles", overlay: null }) },
      ...(own ? [{ label: "Remove tab", icon: "trash", run: drop } as MenuItem] : []),
    ],
  };
}

/** Inbox, Done, Spam and the rest of the fixed places. */
function placeMenu(kind: string): MenuContent {
  const { profileId } = ui.get();
  const accounts = new Set(vault().accounts.filter((a) => !profileId || a.profileId === profileId).map((a) => a.id));
  const readable = ["inbox", "archive", "junk", "trash", "starred"].includes(kind);
  return {
    items: [
      ...(readable ? [readAll((t) => accounts.has(t.acc) && (kind === "starred" ? t.starred : t.roles.has(kind as "inbox")))] : []),
      check(() => syncAll("full")),
      null,
      row("compose", "draft"),
    ],
  };
}

const folderMenu = (acc: string, path: string): MenuContent => ({
  items: [
    readAll((t) => t.acc === acc && t.msgs.some((m) => m.at[path] !== undefined)),
    check(() => { const a = vault().accounts.find((x) => x.id === acc); return a ? syncAccount(a, "full", [path]) : Promise.resolve(); }),
  ],
});

const tagMenu = (id: string): MenuContent => ({
  items: [
    readAll((t) => tagsOf(t).some((x) => x.id === id)), null,
    { label: "Edit tags", icon: "tag", run: () => ui.set({ settings: "automations", overlay: null }) },
    { label: "Delete tag", icon: "trash", run: () => { if (JSON.stringify(ui.get().view) === JSON.stringify({ kind: "tag", id })) go({ kind: "inbox" }); deleteTag(id); } },
  ],
});

const appMenu = (): MenuContent => ({
  items: [
    row("compose", "draft"), row("search", "search"), { ...check(() => syncAll("full")), keys: key("refresh") }, null,
    ...(ui.get().open || ui.get().settings ? [] : [row("filter-unread", "filter"), row("select-all", "list")]), row("sidebar", "sidebar"), null,
    row("add-account", "plus"), row("light", "eye"), row("settings", "settings"),
  ],
});

function linkMenu(a: HTMLAnchorElement): MenuContent {
  if (/^mailto:/i.test(a.href)) {
    const email = decodeURIComponent(a.href.replace(/^mailto:/i, "").split("?")[0]);
    return { ...personMenu(email, ""), items: [{ label: "Write to this address", icon: "draft", run: () => composeTo(a.href) }, ...personMenu(email, "").items.slice(1)] };
  }
  const open = () => (window.koel ? window.koel.openExternal(a.href) : void window.open(a.href, "_blank", "noopener,noreferrer"));
  // The title is where the link really goes, whatever its text claims.
  return { title: a.href.replace(/^https?:\/\//, ""), items: [{ label: "Open link", icon: "link", run: open }, { label: "Copy link", icon: "copy", run: () => copyText(a.href) }] };
}

/** Text someone has marked, with its formatting kept when it is pasted elsewhere. */
function selectionMenu(doc: Document, text: string): MenuContent {
  return {
    items: [
      { label: "Copy", icon: "copy", keys: "mod+c", run: () => { if (!doc.execCommand("copy")) copyText(text); } },
      { label: `Search mail for "${short(text, 20)}"`, icon: "search", run: () => go({ kind: "search", text: text.slice(0, 80) }) },
    ],
  };
}

const marked = (el: Element, x: number, y: number): string => {
  const s = el.ownerDocument.getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return "";
  const hit = [...s.getRangeAt(0).getClientRects()].some((r) => x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2);
  return hit ? s.toString().replace(/\s+/g, " ").trim() : "";
};

/** `x` and `y` are inside the element's own document, which for a message is its frame. */
function contentFor(el: Element, frame: HTMLIFrameElement | null, x: number, y: number): { content: MenuContent; held: HTMLElement | null } | null {
  const text = marked(el, x, y);
  if (text) return { content: selectionMenu(el.ownerDocument, text), held: null };
  const link = el.closest<HTMLAnchorElement>("a[href]");
  if (link) return { content: linkMenu(link), held: null };
  const outer = frame ?? el;
  const held = outer.closest<HTMLElement>("[data-menu]");
  const d = held?.dataset;
  const id = d?.id ?? "";
  const content =
    d?.menu === "thread" ? threadMenu(id)
    : d?.menu === "message" ? messageMenu(id)
    : d?.menu === "file" ? fileMenu(id, d.part!)
    : d?.menu === "person" ? personMenu(id, d.name ?? "")
    : d?.menu === "account" ? accountMenu(id)
    : d?.menu === "profile" ? profileMenu(id)
    : d?.menu === "tab" ? tabMenu(id)
    : d?.menu === "place" ? placeMenu(id)
    : d?.menu === "folder" ? folderMenu(id, d.path!)
    : d?.menu === "tag" ? tagMenu(id)
    : d?.menu === "login" ? loginMenu()
    : outer.closest(".app") && !outer.closest(".scrim, .compose-scrim, .composer, .settings, .chat") ? appMenu() : null;
  return content && { content, held: d?.menu === "message" || held?.classList.contains("reading") ? null : held };
}

const FIELD = "input, textarea, select, [contenteditable='true'], [contenteditable='']";

export function menuFrom(e: MouseEvent, frame: HTMLIFrameElement | null = null): void {
  const el = e.target as Element | null;
  if (!el?.closest || session.get().status !== "open" || setup.get().active) return;
  // Shift asks for the browser's own menu. Text fields always keep it, for spelling and paste.
  if (e.shiftKey || el.closest(FIELD)) return;
  // A finger held on a row selects it instead.
  if ((e as PointerEvent).pointerType === "touch") {
    if (el.closest(".row")) e.preventDefault();
    return;
  }
  let { clientX: x, clientY: y } = e;
  let target = el;
  // From the keyboard there is no pointer: use the row that has the focus.
  if (e.button !== 2 && !e.ctrlKey && el.classList.contains("scroller")) {
    const id = ui.get().focus;
    const line = id && document.getElementById(`t-${id}`);
    if (line) {
      const r = line.getBoundingClientRect();
      target = line;
      x = r.left + 40;
      y = r.bottom - 6;
    }
  }
  const found = contentFor(target, frame, x, y);
  if (!found) return;
  e.preventDefault();
  const off = frame?.getBoundingClientRect();
  openMenu(found.content, x + (off?.left ?? 0), y + (off?.top ?? 0), found.held);
}

/** A second right click while a menu is open: find what is under it, inside a message too. */
export function menuAt(x: number, y: number): void {
  const el = document.elementFromPoint(x, y);
  if (!el || el.closest(FIELD)) return;
  const frame = el instanceof HTMLIFrameElement ? el : null;
  const off = frame?.getBoundingClientRect();
  const inner = frame?.contentDocument?.elementFromPoint(x - off!.left, y - off!.top) ?? el;
  const found = contentFor(inner, frame, x - (off?.left ?? 0), y - (off?.top ?? 0));
  if (found) openMenu(found.content, x, y, found.held);
}
